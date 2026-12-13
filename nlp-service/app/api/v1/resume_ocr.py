from io import BytesIO
import re
import unicodedata

import fitz
import pytesseract
from fastapi import APIRouter, File, HTTPException, UploadFile
from PIL import Image
from app.services.resume_layout import extract_layout_sections

router = APIRouter(prefix="/resume-ocr", tags=["resume-ocr"])
MAX_PDF_BYTES = 10 * 1024 * 1024
MAX_OCR_PAGES = 5
MAX_TEXT_CHARS = 20_000


def normalize_text(value: str) -> str:
    value = unicodedata.normalize('NFKC', value)
    value = re.sub(r'[\u200b\ufeff\u00ad]', '', value)
    value = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", value)
    value = value.replace("\r\n", "\n").replace("\r", "\n")
    return re.sub(r"[^\S\n]+", " ", value).strip()[:MAX_TEXT_CHARS]


@router.post("")
async def post_resume_ocr(file: UploadFile = File(...), text_only: bool = False, layout: bool = False):
    if file.content_type != "application/pdf" or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="A PDF file is required")
    data = await file.read(MAX_PDF_BYTES + 1)
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(status_code=413, detail="PDF exceeds 10 MB")
    if not data.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Invalid PDF")
    try:
        with fitz.open(stream=data, filetype="pdf") as document:
            if document.is_encrypted:
                raise HTTPException(status_code=400, detail="Encrypted PDF is not supported")
            if text_only or layout:
                pieces = []
                length = 0
                for page in document:
                    piece = page.get_text(sort=True)
                    pieces.append(piece)
                    length += len(piece)
                    if length >= MAX_TEXT_CHARS:
                        break
                result = {"text": normalize_text('\n'.join(pieces)), "method": "pdf_text", "page_count": len(pieces)}
                if layout:
                    structured, diagnostics = extract_layout_sections(document[:len(pieces)], MAX_TEXT_CHARS)
                    result.update(resume_structured=structured, layout_diagnostics=diagnostics)
                return result
            page_count = min(document.page_count, MAX_OCR_PAGES)
            pieces = []
            for page in document[:MAX_OCR_PAGES]:
                pixmap = page.get_pixmap(dpi=150, alpha=False)
                image = Image.open(BytesIO(pixmap.tobytes("png")))
                pieces.append(pytesseract.image_to_string(image, lang="tha+eng"))
            text = normalize_text("\n".join(pieces))
            return {"text": text, "method": "ocr", "page_count": page_count}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail="Unable to process PDF") from None
