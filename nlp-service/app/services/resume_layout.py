"""Project native PDF evidence only inside geometrically bounded sections."""
from statistics import median
from math import isfinite
import re
import unicodedata

from app.nlp.matching.evidence import (
    FORBIDDEN, normalize, section_heading, standalone_role, structured_resume_evidence, technical_projection,
)


def page_lines(page):
    groups = {}
    for left, top, right, bottom, text, block, line, *_ in page.get_text('words', sort=True):
        if not all(isfinite(value) for value in (left, top, right, bottom)) or right <= left or bottom <= top:
            continue
        groups.setdefault((block, line), []).append((left, top, right, bottom, text))
    rows = []
    for words in groups.values():
        words.sort(key=lambda word: word[0])
        height = median(word[3] - word[1] for word in words)
        runs = [[]]
        for word in words:
            # Separate columns even when MuPDF put them in one logical line.
            if runs[-1] and word[0] - runs[-1][-1][2] > 1.5 * height:
                runs.append([])
            runs[-1].append(word)
        for run in runs:
            text = unicodedata.normalize('NFKC', ' '.join(word[4] for word in run))
            text = re.sub(r'[\u200b\ufeff\u00ad]', '', text).strip()
            text = re.sub(r'^\s*[•▪●◦‣∙·*\-–—]+\s*', '', text)
            if text:
                rows.append({'text': text, 'left': min(w[0] for w in run), 'right': max(w[2] for w in run),
                             'top': min(w[1] for w in run), 'bottom': max(w[3] for w in run)})
    return sorted(rows, key=lambda row: (row['top'], row['left']))


def extract_layout_sections(document, max_chars=20_000):
    accepted = {'skills': [], 'about': [], 'targets': []}
    header_roles = set()
    diagnostics = {'pages': 0, 'headings': 0, 'accepted_lines': 0, 'rejected_lines': 0}
    consumed = 0
    for page_number, page in enumerate(document):
        rows = page_lines(page)
        if consumed >= max_chars:
            break
        if not rows:
            continue
        diagnostics['pages'] += 1
        height = median(row['bottom'] - row['top'] for row in rows)
        tolerance = height / 2
        headings = []
        for row in rows:
            heading = section_heading(row['text'])
            if heading and heading[1] and section_heading(heading[1]):
                heading = ('excluded', '')  # Adjacent labels without a separable column are ambiguous.
            # Explicit unknown labels are boundaries, never alternative evidence sources.
            if heading or row['text'].endswith((':', '：')) or FORBIDDEN.search(normalize(row['text'])):
                headings.append({**row, 'kind': heading[0] if heading else 'excluded',
                                 'inline': heading[1] if heading else '', 'known': bool(heading), 'lane': None})
        diagnostics['headings'] += len(headings)
        if not any(heading['known'] for heading in headings):
            diagnostics['rejected_lines'] += len(rows)
            consumed += sum(len(row['text']) for row in rows)
            continue
        anchors = []
        for heading in sorted((item for item in headings if item['known']), key=lambda item: item['left']):
            if not anchors or heading['left'] - anchors[-1] > height:
                anchors.append(heading['left'])
            heading['lane'] = len(anchors) - 1
        for row in rows:
            lanes = [i for i, anchor in enumerate(anchors) if row['left'] >= anchor - tolerance]
            if not lanes:
                continue
            lane = max(lanes)
            first = min(item['top'] for item in headings if item['known'] and item['lane'] == lane)
            label_like = row['text'].isupper() or re.fullmatch(r'(?:[A-Z][a-z]+\s*){1,6}', row['text'])
            if row['top'] > first and row['bottom'] - row['top'] > 1.2 * height and label_like and not section_heading(row['text']):
                headings.append({**row, 'kind': 'excluded', 'inline': '', 'known': False, 'lane': lane})
                diagnostics['headings'] += 1
        for heading in headings:
            if heading['lane'] is None:
                lanes = [i for i, anchor in enumerate(anchors) if heading['left'] >= anchor - tolerance]
                heading['lane'] = max(lanes) if lanes else -1
        for heading in headings:
            later = [other['top'] - tolerance for other in headings
                     if other['lane'] == heading['lane'] and other['top'] > heading['top'] + tolerance]
            heading['end'] = min(later, default=page.rect.height)
            heading['blocked'] = False
        for row in rows:
            if consumed + len(row['text']) > max_chars:
                return _project(accepted, header_roles, diagnostics)
            consumed += len(row['text'])
            center = (row['top'] + row['bottom']) / 2
            lanes = [i for i, anchor in enumerate(anchors) if row['left'] >= anchor - tolerance]
            if not lanes:
                diagnostics['rejected_lines'] += 1
                continue
            lane = max(lanes)
            right = anchors[lane + 1] - tolerance if lane + 1 < len(anchors) else page.rect.width
            if row['right'] > right:
                diagnostics['rejected_lines'] += 1
                continue
            column = [heading for heading in headings if heading['lane'] == lane]
            first = min(heading['top'] for heading in column)
            if page_number == 0 and row['bottom'] < first - tolerance:
                # Header roles must be whole declarations above all sections in their own column.
                header_roles.update(standalone_role(row['text']))
            owners = [heading for heading in column
                      if heading['top'] - tolerance <= center < heading['end']]
            if len(owners) != 1:
                diagnostics['rejected_lines'] += 1
                continue
            owner = owners[0]
            if owner['kind'] not in accepted or owner['blocked']:
                diagnostics['rejected_lines'] += 1
                continue
            text = owner['inline'] if row['top'] == owner['top'] and row['left'] == owner['left'] else row['text']
            if not text:
                continue
            if FORBIDDEN.search(normalize(text)):
                owner['blocked'] = True
                diagnostics['rejected_lines'] += 1
                continue
            label_like = text.isupper() or re.fullmatch(r'(?:[A-Z][a-z]+\s*){1,6}', text)
            if label_like and not technical_projection([text])[1] and not standalone_role(text):
                owner['blocked'] = True
                diagnostics['rejected_lines'] += 1
                continue
            accepted[owner['kind']].append(text)
            diagnostics['accepted_lines'] += 1
    return _project(accepted, header_roles, diagnostics)


def _project(accepted, header_roles, diagnostics):
    explicit = '; '.join(accepted['targets'])[:255]
    title = explicit or (next(iter(header_roles)) if len(header_roles) == 1 else '')
    evidence = structured_resume_evidence(accepted['skills'], title, '\n'.join(accepted['about']))
    # Transport only controlled catalog projections; no raw biography/contact text.
    return {'technical_skills': evidence['skills'], 'job_title': '; '.join(evidence['target_titles'])[:255],
            'about_me': evidence['semantic_text'][:8001]}, diagnostics
