# Third-Party Licenses & Brand Notices

PUPSJ HUB's source code is licensed under the MIT License (`LICENSE`). Third-party libraries, fonts, models, and institutional trademarks used in this repository remain the property of their respective owners under their own terms.

## Institutional Name & Seal Notice

- **Polytechnic University of the Philippines (PUP) — San Juan Campus** name and official seal (`FRONT END/icons/pup_logo.png`) are trademarks/emblems of the Polytechnic University of the Philippines. Use on a public domain requires campus authorization. Administrators may also upload a custom logo via **System Maintenance**.

## Frontend Assets & Libraries

- **Font Awesome Free 6.5.1** (`FRONT END/vendor/fontawesome/`) — Icons: CC BY 4.0, Fonts: SIL OFL 1.1, Code: MIT License.
- **jsPDF** (`FRONT END/vendor/jspdf.umd.min.js`) — MIT License (Copyright James Hall / Parallax & contributors).
- **jsPDF-AutoTable** (`FRONT END/vendor/jspdf.plugin.autotable.min.js`) — MIT License (Copyright Simon Bengtsson).
- **SheetJS Community Edition (`xlsx` 0.20.1)** (loaded via `cdn.sheetjs.com` when importing spreadsheets) — Apache License 2.0.
- **Google Fonts** (`Plus Jakarta Sans`, `Inter`, `DM Sans`) — SIL Open Font License 1.1.

## Backend & AI Libraries

- Node.js dependencies (`package.json`) — Express, MySQL2, Helmet, BcryptJS, JsonWebToken, Multer, Nodemailer, UUID, etc. (MIT / ISC / BSD).
- Python dependencies (`ai/requirements.txt`) — FastAPI (MIT), Uvicorn (BSD-3), PyPDF (BSD-3), pdfplumber (MIT), scikit-learn (BSD-3), NumPy (BSD-3), Pillow (HPND), sentence-transformers (Apache-2.0), PyTorch (BSD-3).
- Pre-trained HuggingFace models downloaded at setup (`paraphrase-multilingual-MiniLM-L12-v2`, `clip-ViT-B-32`) — subject to their respective model cards (Apache-2.0 / MIT).
