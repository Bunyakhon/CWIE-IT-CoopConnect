"""Technical token preservation for matching only; common/chatbot text stays unchanged."""
import re

from app.nlp.common.preprocessing import tokenize as common_tokenize

# Match complete technical names before the common cleaner removes punctuation.
# ASCII boundaries allow adjacent Thai text; longest dotted names come first.
_TECHNICAL = re.compile(
    r"(?<![a-z0-9_.+#])(?:asp\.net|node\.js|next\.js|vue\.js|react\.js|\.net|ci/cd|c\+\+|c#)(?![a-z0-9_+#])",
    re.IGNORECASE,
)


def tokenize(text: str) -> list[str]:
    tokens = []
    start = 0
    for match in _TECHNICAL.finditer(text):
        tokens.extend(common_tokenize(text[start:match.start()]))
        tokens.append(match.group().lower())
        start = match.end()
    tokens.extend(common_tokenize(text[start:]))
    return tokens


def tokenize_to_string(text: str) -> str:
    return " ".join(tokenize(text))
