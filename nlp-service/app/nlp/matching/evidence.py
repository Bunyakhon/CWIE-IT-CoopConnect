"""Conservative, bilingual evidence projection. Never embed a complete CV.

Only labelled CV skills/about/desired-role sections and header roles are eligible.
Unclassified/excluded sections, unknown prose and identifying data are omitted.
Aliases collapse spelling variants; related skills never imply each other.
"""
import re
import unicodedata

# Canonical names and literal aliases, not inferred skill prerequisites.
SKILLS = {
    'HTML': ['html5', 'เอชทีเอ็มแอล'], 'CSS': ['css3', 'ซีเอสเอส'],
    'JavaScript': ['javascript', 'java script', 'js', 'จาวาสคริปต์', 'จาวาสคริปท์'],
    'TypeScript': ['typescript', 'type script', 'ts', 'ไทป์สคริปต์'],
    'Python': ['ไพธอน', 'ไพทอน'], 'Java': ['จาวา'], 'C': [], 'C++': ['cpp'], 'C#': ['c sharp', 'csharp'],
    'PHP': [], 'Go': ['golang'], 'Rust': [], 'Ruby': [], 'Kotlin': [], 'Swift': [], 'Dart': [],
    'R': ['r language'], 'Scala': [], 'Elixir': [], 'Lua': [], 'Perl': [], 'Bash': ['shell scripting'],
    'SQL': ['เอสคิวแอล'], 'MySQL': ['my sql'], 'PostgreSQL': ['postgres', 'postgre sql'],
    'SQL Server': ['mssql', 'microsoft sql server'], 'SQLite': [], 'Oracle Database': ['oracle db'],
    'MongoDB': ['mongo db'], 'Redis': [], 'Firebase': [], 'Supabase': [],
    'React': ['react.js', 'reactjs'], 'React Native': ['react-native', 'reactnative'], 'Vue': ['vue.js', 'vuejs'],
    'Angular': [], 'AngularJS': ['angular.js'], 'Next.js': ['nextjs', 'next js'], 'Nuxt': ['nuxt.js', 'nuxtjs'],
    'Node.js': ['nodejs', 'node js'], 'Express': ['express.js', 'expressjs'],
    'jQuery': [], 'Svelte': [], 'Bootstrap': [], 'Tailwind CSS': ['tailwind', 'tailwindcss'],
    'Laravel': [], 'Django': [], 'Flask': [], 'FastAPI': ['fast api'], 'Spring': [], 'Spring Boot': [],
    '.NET': ['dotnet'], '.NET Core': ['dotnet core'], 'ASP.NET': ['aspnet'], 'Flutter': [], 'Unity': [], 'Unreal Engine': [],
    'Git': [], 'GitHub': [], 'GitLab': [], 'Docker': [], 'Kubernetes': ['k8s'],
    'Jenkins': [], 'CI/CD': ['ci cd', 'continuous integration', 'continuous delivery'],
    'Terraform': [], 'Ansible': [], 'AWS': ['amazon web services'], 'Azure': ['microsoft azure'],
    'Google Cloud': ['gcp', 'google cloud platform'], 'Linux': ['ลินุกซ์'], 'Windows Server': [],
    'Routing': ['เราท์ติ้ง', 'การกำหนดเส้นทางเครือข่าย'], 'Switching': ['สวิตชิ่ง', 'การสวิตช์'],
    'Hardware Installation': ['การติดตั้งฮาร์ดแวร์'],
    'TCP/IP': ['tcp ip'], 'DNS': [], 'DHCP': [], 'VLAN': [], 'VPN': [], 'Firewall': ['ไฟร์วอลล์'],
    'Network Security': ['ความปลอดภัยเครือข่าย'], 'Cybersecurity': ['cyber security', 'ความมั่นคงปลอดภัยไซเบอร์'],
    'Wireshark': [], 'Cisco IOS': [], 'REST API': ['restful', 'rest api', 'restful api'],
    'GraphQL': [], 'WebSocket': [], 'gRPC': [], 'Microservices': [],
    'Figma': [], 'Adobe Photoshop': ['photoshop'], 'Adobe Illustrator': ['illustrator'],
    'UX Design': ['ux', 'user experience design', 'ออกแบบประสบการณ์ผู้ใช้'],
    'UI Design': ['ui', 'user interface design', 'ออกแบบส่วนติดต่อผู้ใช้'],
    'Selenium': [], 'Cypress': [], 'Playwright': [], 'Jest': [], 'Pytest': [], 'Postman': [],
    'Unit Testing': ['unit test', 'ทดสอบหน่วย'], 'Software Testing': ['ทดสอบซอฟต์แวร์'],
    'Machine Learning': ['ml', 'แมชชีนเลิร์นนิง', 'การเรียนรู้ของเครื่อง'],
    'Deep Learning': ['ดีปเลิร์นนิง'], 'NLP': ['natural language processing', 'ประมวลผลภาษาธรรมชาติ'],
    'TensorFlow': [], 'PyTorch': [], 'scikit-learn': ['sklearn'], 'Pandas': [], 'NumPy': [],
    'Power BI': ['powerbi'], 'Tableau': [], 'Excel': ['microsoft excel'], 'ETL': [], 'Apache Spark': ['pyspark'],
    'Data Analysis': ['วิเคราะห์ข้อมูล'], 'Data Visualization': ['การแสดงข้อมูล'],
    'OOP': ['object oriented programming', 'object-oriented programming'],
    'Agile': [], 'Scrum': [], 'Jira': [],
}

RELATIONS = {
    'web languages': ['HTML', 'CSS', 'JavaScript', 'TypeScript'],
    'web frameworks': ['React', 'Vue', 'Angular', 'AngularJS', 'Svelte', 'Next.js', 'Nuxt'],
    'backend frameworks': ['Spring', 'Spring Boot', '.NET', '.NET Core', 'ASP.NET', 'Node.js', 'Express'],
    'databases': ['SQL', 'MySQL', 'PostgreSQL', 'SQL Server', 'SQLite', 'MongoDB', 'Redis'],
    'networking': ['Routing', 'Switching', 'TCP/IP', 'DNS', 'DHCP', 'VLAN', 'VPN'],
}

# Roles may share a family, but that never adds skills to the candidate.
ROLES = {
    'Frontend Developer': ('software', 'frontend', ['front end developer', 'front-end developer', 'frontend engineer', 'frontend software engineer', 'software engineer (frontend)', 'นักพัฒนาฟรอนต์เอนด์']),
    'Backend Developer': ('software', 'backend', ['back end developer', 'back-end developer', 'backend engineer', 'backend software engineer', 'software engineer (backend)', 'นักพัฒนาแบ็กเอนด์']),
    'Full Stack Developer': ('software', 'fullstack', ['full-stack developer', 'fullstack developer', 'นักพัฒนาฟูลสแตก']),
    'Web Developer': ('software', 'web', ['web programmer', 'นักพัฒนาเว็บไซต์', 'โปรแกรมเมอร์เว็บ']),
    'Software Engineer': ('software', 'general', ['software developer', 'programmer', 'โปรแกรมเมอร์', 'นักพัฒนาซอฟต์แวร์', 'วิศวกรซอฟต์แวร์']),
    'Mobile Developer': ('software', 'mobile', ['mobile application developer', 'android developer', 'ios developer', 'นักพัฒนาแอปพลิเคชันมือถือ']),
    'Data Analyst': ('data', 'analysis', ['นักวิเคราะห์ข้อมูล']),
    'Data Engineer': ('data', 'engineering', ['วิศวกรข้อมูล']),
    'Data Scientist': ('data', 'science', ['นักวิทยาศาสตร์ข้อมูล']),
    'Machine Learning Engineer': ('data', 'ml', ['ml engineer', 'ai engineer', 'วิศวกรปัญญาประดิษฐ์']),
    'Network Engineer': ('infrastructure', 'network', ['network administrator', 'วิศวกรเครือข่าย', 'ผู้ดูแลเครือข่าย']),
    'System Administrator': ('infrastructure', 'system', ['sysadmin', 'system engineer', 'ผู้ดูแลระบบ']),
    'DevOps Engineer': ('infrastructure', 'devops', ['devops', 'site reliability engineer', 'sre']),
    'Cloud Engineer': ('infrastructure', 'cloud', ['วิศวกรคลาวด์']),
    'Cybersecurity Analyst': ('security', 'security', ['security analyst', 'security engineer', 'soc analyst', 'นักวิเคราะห์ความปลอดภัยไซเบอร์']),
    'Software Tester': ('quality', 'testing', ['qa engineer', 'qa tester', 'quality assurance engineer', 'software test engineer', 'นักทดสอบซอฟต์แวร์']),
    'UX/UI Designer': ('design', 'uxui', ['ux designer', 'ui designer', 'ux/ui designer', 'ux ui designer', 'นักออกแบบยูเอ็กซ์', 'นักออกแบบยูไอ']),
    'IT Support': ('support', 'it', ['technical support', 'help desk', 'helpdesk', 'เจ้าหน้าที่ไอที', 'สนับสนุนด้านไอที']),
    'Business Analyst': ('analysis', 'business', ['นักวิเคราะห์ธุรกิจ']),
    'System Analyst': ('analysis', 'system', ['systems analyst', 'นักวิเคราะห์ระบบ']),
}

CONCEPTS = {
    'web application development': ['web application', 'web development', 'website development', 'พัฒนาเว็บไซต์', 'พัฒนาเว็บแอปพลิเคชัน'],
    'frontend development': ['front end', 'front-end', 'frontend', 'ฟรอนต์เอนด์'],
    'backend development': ['back end', 'back-end', 'backend', 'แบ็กเอนด์'],
    'software development': ['software development', 'พัฒนาซอฟต์แวร์', 'เขียนโปรแกรม'],
    'mobile application development': ['mobile application', 'mobile app', 'แอปพลิเคชันมือถือ'],
    'database design': ['database design', 'ออกแบบฐานข้อมูล'],
    'network administration': ['network administration', 'ดูแลเครือข่าย'],
    'data analytics': ['data analytics', 'data analysis', 'วิเคราะห์ข้อมูล'],
    'software testing': ['software testing', 'ทดสอบซอฟต์แวร์'],
    'interface design': ['interface design', 'ออกแบบส่วนติดต่อผู้ใช้'],
    'cloud infrastructure': ['cloud infrastructure', 'โครงสร้างพื้นฐานคลาวด์'],
}

HEADINGS = {
    'skills': ['technical skills', 'computer skills', 'programming skills', 'skills and abilities', 'hard skills', 'skills', 'ทักษะทางเทคนิค', 'ทักษะคอมพิวเตอร์', 'ความสามารถทางคอมพิวเตอร์', 'ทักษะ'],
    'about': ['about me', 'professional summary', 'personal summary', 'summary', 'เกี่ยวกับฉัน', 'เกี่ยวกับตัวฉัน', 'แนะนำตัว', 'สรุปเกี่ยวกับตนเอง'],
    'targets': ['desired job title', 'desired position', 'position of interest', 'positions of interest', 'interested positions', 'target role', 'career objective', 'job objective', 'objective', 'ตำแหน่งงานที่สนใจ', 'ตำแหน่งที่สนใจ', 'ตำแหน่งที่ต้องการ', 'เป้าหมายการทำงาน', 'วัตถุประสงค์'],
    'excluded': ['education', 'academic background', 'qualifications', 'ประวัติการศึกษา', 'การศึกษา', 'ประวัติการทำงาน', 'ประวัติฝึกงาน', 'ประสบการณ์ฝึกงาน', 'ประวัติส่วนตัว', 'work experience', 'professional experience', 'employment history', 'work history', 'experience', 'ประสบการณ์ทำงาน', 'ประสบการณ์', 'projects', 'project', 'portfolio', 'projects & portfolio', 'ผลงาน', 'โครงงาน', 'certifications', 'certificates', 'awards', 'licenses', 'ใบรับรอง', 'ประกาศนียบัตร', 'personal information', 'contact information', 'contact', 'references', 'ข้อมูลส่วนตัว', 'ข้อมูลติดต่อ', 'ผู้ติดต่ออ้างอิง', 'activities', 'กิจกรรม'],
}

HEADINGS['excluded'].extend(['language skills', 'languages', 'related skills', 'training', 'courses',
                            'ทักษะภาษา', 'ภาษา', 'ทักษะที่เกี่ยวข้อง', 'การฝึกอบรม', 'อบรม'])

FORBIDDEN = re.compile(unicodedata.normalize('NFKC',
    r'education|university|college|school|bachelor|master.?s|degree|major|gpax?|graduat|'
    r'\b(?:built|developed|implemented|created|managed|maintained|employed)\b|บริษัท|เคยทำ|work\s*experience|employment|previous\s*(?:role|job)|worked\s+(?:as|at|for)|experience\s+(?:at|in|with)|'
    r'projects?|portfolio|certif|licensed|interned|internship\s+at|'
    r'personal\s*(?:info|data)|my\s+name|name\s*:|ชื่อ\s*[:：]|contact|e-?mail|phone|address|date\s*of\s*birth|nationality|marital|'
    r'มหาวิทยาลัย|วิทยาลัย|โรงเรียน|ปริญญา|สาขา|เกรด|จบการศึกษา|สำเร็จการศึกษา|ประสบการณ์|เคยทำงาน|'
    r'โครงงาน|โปรเจ[กค]ต์|ผลงาน|ใบรับรอง|ประกาศนียบัตร|ฝึกงานที่|โทรศัพท์|อีเมล|ที่อยู่|วันเกิด|สัญชาติ|อายุ\s*\d|'
    r'\b(?:19|20)\d{2}\b|\b25\d{2}\b|\b\d+\s*(?:years?|ปี)\b|@|https?://|www\.|\d[\d\s()+-]{7,}'), re.I,
)
NEGATIVE = re.compile(unicodedata.normalize('NFKC', r'(?:\bno\b|\bnot\b|\bwithout\b|\black\w*\b|\bnever\b|ไม่มี|ไม่เคย|ไม่สามารถ|ไม่ถนัด|ไม่จำเป็น|ไม่ต้อง|ยังไม่)'), re.I)

def normalize(text: str) -> str:
    text = re.sub(r'[\u200b\ufeff\u00ad]', '', unicodedata.normalize('NFKC', text))
    return re.sub(r'\s+', ' ', text.casefold()).strip()

def pattern(alias: str):
    # ASCII guards preserve adjacent Thai text, and distinguish Java/JavaScript, C/C++/C#, SQL/MySQL.
    return re.compile(r'(?<![a-z0-9_.+#])' + re.escape(normalize(alias)).replace(r'\ ', r'\s+') + r'(?![a-z0-9_+#])', re.I)

def compile_catalog(catalog):
    return [(name, pattern(alias)) for name, aliases in catalog.items() for alias in sorted(set([name, *aliases]), key=len, reverse=True)]

SKILL_PATTERNS = compile_catalog(SKILLS)
ROLE_PATTERNS = compile_catalog({name: values[2] for name, values in ROLES.items()})
CONCEPT_PATTERNS = compile_catalog(CONCEPTS)

def literal_evidence(text, patterns):
    cleaned = normalize(text)
    evidence = []
    occupied = []
    # Longest complete names win (React Native must not also assert React).
    hits = sorted([(match.start(), match.end(), name) for name, regex in patterns for match in regex.finditer(cleaned)], key=lambda hit: (-(hit[1]-hit[0]), hit[0], hit[2]))
    for start, end, name in hits:
        if any(start < right and end > left for left, right in occupied):
            continue
        occupied.append((start, end))
        if name == 'Go' and cleaned[start:end] == 'go' and (re.search(r'\b(?:to|will|can|must)\s+$', cleaned[:start]) or re.match(r'\s+(?:to|into|home)\b', cleaned[end:])):
            continue
        sentence_start = max(cleaned.rfind('.', 0, start), cleaned.rfind(';', 0, start), cleaned.rfind('\n', 0, start)) + 1
        if NEGATIVE.search(cleaned[max(sentence_start, start-60):start]) or re.match(unicodedata.normalize('NFKC', r'\s+(?:is\s+)?(?:not\s+required|ไม่จำเป็น)'), cleaned[end:]):
            continue
        if name not in evidence:
            evidence.append(name)
    return sorted(evidence, key=str.casefold)

def skills(text):
    return literal_evidence(text, SKILL_PATTERNS)

def roles(text):
    return literal_evidence(text, ROLE_PATTERNS)

def technical_projection(lines):
    safe = [line for line in lines if not FORBIDDEN.search(normalize(line))]
    found = sorted(set(name for line in safe for name in skills(line)), key=str.casefold)
    concepts = sorted(set(name for line in safe for name in literal_evidence(line, CONCEPT_PATTERNS)))
    # Only technical concepts/skill names reach the encoder, never names, biography or free-form PII.
    return found, '; '.join([*found, *concepts])

def section_heading(line):
    for kind, aliases in HEADINGS.items():
        for alias in sorted(aliases, key=len, reverse=True):
            label = re.escape(normalize(alias)).replace(r'\ ', r'\s+')
            match = re.match(r'^' + label + r'(?:\s*[:：|•▪●◦‣∙·–—]\s*|\s+|$)(.*)$', line, re.I)
            if match:
                return kind, re.sub(r'^[-–—•▪●]+\s*', '', match.group(1)).strip()
    return None


def standalone_role(line):
    if FORBIDDEN.search(normalize(line)) or NEGATIVE.search(normalize(line)):
        return []
    title = re.sub(r'^(?:intern(?:ship)?|trainee|นักศึกษาฝึกงาน)\s+|\s+(?:intern(?:ship)?|trainee|นักศึกษาฝึกงาน)$', '', normalize(line))
    return sorted(set(name for name, regex in ROLE_PATTERNS if regex.fullmatch(title)))


def structured_resume_evidence(technical_skills, job_title, about_me):
    # Fields have explicit source boundaries; never reconstruct a free-form CV.
    ignored = 0

    def scoped_lines(value):
        nonlocal ignored
        result = []
        lines = unicodedata.normalize('NFKC', value).splitlines()
        for index, line in enumerate(lines):
            if section_heading(line) or FORBIDDEN.search(normalize(line)):
                ignored += len(lines) - index
                break
            if line.strip():
                result.append(line)
        return result

    skill_lines = [line for value in technical_skills for line in scoped_lines(value)]
    about_lines = scoped_lines(about_me)
    found, semantic = technical_projection([*skill_lines, *about_lines])
    targets = roles(job_title) if not FORBIDDEN.search(normalize(job_title)) and not section_heading(job_title) else []
    about = resume_evidence('About Me:\n' + '\n'.join(about_lines))
    return {'skills': found, 'semantic_text': semantic,
            'target_titles': sorted(set([*targets, *about['target_titles']])),
            'sections': [key for key, present in [('skills', skill_lines), ('about', about_lines), ('targets', targets)] if present],
            'ignored_lines': ignored, 'scope': 'source-scoped structured fields; technical concept projection only'}


def resume_evidence(text):
    section = None
    accepted = {'skills': [], 'about': [], 'targets': []}
    detected = set()
    ignored = 0
    header = True
    header_targets = []
    for raw in unicodedata.normalize('NFKC', text).splitlines():
        line = re.sub(r'[\u200b\ufeff\u00ad]', '', raw)
        line = re.sub(r'^\s*[•▪●◦‣∙·*\-–—]+\s*', '', line).strip()
        if not line:
            continue
        heading = section_heading(line)
        if heading:
            section, line = heading
            detected.add(section)
            header = False
        elif header and not FORBIDDEN.search(line):
            # A standalone header role is evidence; arbitrary biography/past roles are not.
            found_roles = standalone_role(line)
            header_targets.extend(found_roles)
            if found_roles:
                detected.add('header_title')
                continue
        elif line.endswith((':', '：')) or ((line.isupper() or re.fullmatch(r'(?:[A-Z][a-z]+\s*){1,6}', line)) and not skills(line) and not (section == 'targets' and roles(line))):
            section = None
        if FORBIDDEN.search(line):
            section = None
        if section not in accepted or not line:
            ignored += bool(line); continue
        accepted[section].append(line)
    # About Me is not an alternate channel for biography or past project/work achievements.
    about = [line for line in accepted['about'] if re.search(r'skills?|knowledge|proficien|develop(?:er|ment)?|programming|engineer|ทักษะ|พัฒนา|เขียนโปรแกรม|เชี่ยวชาญ|ถนัด|สนใจ', line, re.I)]
    found, semantic = technical_projection([*accepted['skills'], *about])
    targets = sorted(set(header_targets + [role for line in accepted['targets'] for role in roles(line)]))
    # About Me can supply an explicit intent marker, never an unlabelled past job title.
    for line in accepted['about']:
        intent = re.search(unicodedata.normalize('NFKC', r'(?:interested\s+in|seeking|looking\s+for|aspire\s+to|สนใจตำแหน่ง|ต้องการสมัคร|มุ่งหวังตำแหน่ง)\s*[:：]?\s*(.+)'), line, re.I)
        if intent:
            targets.extend(roles(intent.group(1)))
    return {'skills': found, 'semantic_text': semantic, 'target_titles': sorted(set(targets)),
            'sections': sorted(detected), 'ignored_lines': ignored,
            'scope': 'labelled skills/about/explicit desired roles and standalone header roles; technical concept projection only'}

def profile_evidence(names, text):
    found, semantic = technical_projection([*names, *text.splitlines()])
    return {'skills': found, 'semantic_text': semantic, 'unrecognized_skill_count': sum(not skills(name) for name in names)}

def job_evidence(title, description):
    found, semantic = technical_projection([title, *description.splitlines()])
    return {'skills': found, 'semantic_text': semantic, 'titles': roles(title)}

def normalized_title_score(candidate, job):
    if candidate == job:
        return 1.0
    left, right = ROLES[candidate], ROLES[job]
    if left[0] != right[0]:
        return 0.0
    if left[0] == 'software' and {left[1], right[1]} == {'frontend', 'backend'}:
        return 0.0
    return 0.6  # Explicitly related role family, not an exact specialization match.
