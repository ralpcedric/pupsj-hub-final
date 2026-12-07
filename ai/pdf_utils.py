"""
Permissive-licensed PDF extraction utilities (pypdf BSD-3-Clause + pdfplumber MIT).
"""

import io
import json
import sys
from typing import Any


def extract_pdf_plain_text(path_or_bytes: str | bytes) -> tuple[str, int]:
    from pypdf import PdfReader

    stream = open(path_or_bytes, "rb") if isinstance(path_or_bytes, str) else io.BytesIO(path_or_bytes)
    try:
        reader = PdfReader(stream)
        pages = [(page.extract_text() or "") for page in reader.pages]
        return "\n".join(pages), len(reader.pages)
    finally:
        stream.close()


def parse_resume_pdf_source(source: str | bytes, filename: str = "resume.pdf", max_pages: int = 15) -> dict[str, Any]:
    from pypdf import PdfReader

    stream = open(source, "rb") if isinstance(source, str) else io.BytesIO(source)
    try:
        reader = PdfReader(stream)
        page_count = len(reader.pages)
        pages_text: list[str] = []
        extracted_links: list[dict[str, str]] = []
        seen_uris: set[str] = set()

        for page_idx in range(min(page_count, max_pages)):
            page = reader.pages[page_idx]
            txt = (page.extract_text() or "").strip()
            if txt:
                pages_text.append(txt)

            annots = page.get("/Annots") or []
            if hasattr(annots, "get_object"):
                annots = annots.get_object()
            for annot_ref in annots or []:
                try:
                    annot = annot_ref.get_object() if hasattr(annot_ref, "get_object") else annot_ref
                    action = annot.get("/A")
                    if hasattr(action, "get_object"):
                        action = action.get_object()
                    uri = str((action or {}).get("/URI") or "").strip()
                    if not uri or not uri.lower().startswith(("http://", "https://")) or uri in seen_uris:
                        continue
                    seen_uris.add(uri)
                    extracted_links.append({"uri": uri, "anchor": ""})
                except Exception:
                    continue

        full_text = "\n\n".join(pages_text)[:35000]
        return {
            "filename": filename,
            "page_count": page_count,
            "has_text": bool(full_text.strip()),
            "text": full_text,
            "links": extracted_links[:50],
        }
    finally:
        stream.close()


def parse_offerings_pdf_source(source: str | bytes, filename: str = "offerings.pdf", max_pages: int = 25) -> dict[str, Any]:
    import pdfplumber

    stream = open(source, "rb") if isinstance(source, str) else io.BytesIO(source)
    try:
        pages_text: list[str] = []
        tables: list[list[list[str]]] = []
        with pdfplumber.open(stream) as pdf:
            page_count = len(pdf.pages)
            for page_idx in range(min(page_count, max_pages)):
                page = pdf.pages[page_idx]
                txt = (page.extract_text(layout=True) or page.extract_text() or "").strip()
                if txt:
                    pages_text.append(txt)
                try:
                    for raw_rows in page.extract_tables() or []:
                        clean_rows = [
                            [" ".join(str(cell or "").split()) for cell in row]
                            for row in raw_rows
                            if isinstance(row, (list, tuple)) and any(str(c or "").strip() for c in row)
                        ]
                        if clean_rows:
                            tables.append(clean_rows)
                except Exception:
                    pass

        full_text = "\n\n".join(pages_text)[:60000]
        return {
            "filename": filename,
            "page_count": page_count,
            "has_text": bool(full_text.strip()),
            "text": full_text,
            "tables": tables[:60],
        }
    finally:
        stream.close()


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    pdf_path = sys.argv[2] if len(sys.argv) > 2 else ""
    if mode == "resume" and pdf_path:
        print(json.dumps(parse_resume_pdf_source(pdf_path)))
    elif mode == "offerings" and pdf_path:
        print(json.dumps(parse_offerings_pdf_source(pdf_path)))
    else:
        sys.exit(1)
