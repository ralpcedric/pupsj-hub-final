const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { getUploadSubdir } = require('../utils/uploadPaths');

const MAX_DOCUMENT_MB = Math.max(10, parseInt(process.env.MAX_DOCUMENT_MB || '100', 10) || 100);
const MAX_DOCUMENT_BYTES = MAX_DOCUMENT_MB * 1024 * 1024;
const DOC_CHUNK_SIZE_BYTES = 5 * 1024 * 1024;
const DOC_CHUNK_THRESHOLD_BYTES = 15 * 1024 * 1024;

const MAX_POST_IMAGES = 20;
const MAX_VIDEO_MB = Math.max(5, parseInt(process.env.MAX_VIDEO_MB || '50', 10) || 50);
const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024;
const MAX_POST_MEDIA_FILES = 25;

// Map MIME type -> safe extension (never trust arbitrary user-supplied extensions)
const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
  'video/ogg': '.ogv',
  'video/x-matroska': '.mkv',
  'video/mpeg': '.mpeg',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/csv': '.csv',
  'text/x-csv': '.csv',
  'text/comma-separated-values': '.csv',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/x-rar-compressed': '.rar',
  'application/vnd.rar': '.rar',
  'application/x-7z-compressed': '.7z',
};

const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/gif', 'image/webp'];
const ALLOWED_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];

const ALLOWED_VIDEO_MIMES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
  'video/x-matroska',
  'video/mpeg',
];
const ALLOWED_VIDEO_EXTS = ['.mp4', '.webm', '.mov', '.m4v', '.ogv', '.mkv', '.mpeg'];

const ALLOWED_DOC_MIMES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'application/csv',
  'text/x-csv',
  'text/comma-separated-values',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/vnd.rar',
  'application/x-7z-compressed',
  'application/octet-stream',
  ...ALLOWED_IMAGE_MIMES,
];

const ALLOWED_DOC_EXTS = [
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.ppt', '.pptx',
  '.txt', '.zip', '.rar', '.7z', '.jpg', '.jpeg', '.png', '.gif', '.webp'
];

function resolveSafeDocExtension(originalname, mimetype) {
  const rawExt = path.extname(String(originalname || '')).toLowerCase();
  const mimeExt = MIME_TO_EXT[String(mimetype || '').toLowerCase()] || '';
  if (mimeExt && ALLOWED_DOC_EXTS.includes(mimeExt)) {
    // Prefer exact extension for txt vs csv when extension is allowlisted
    if ((mimeExt === '.txt' || mimeExt === '.csv') && ALLOWED_DOC_EXTS.includes(rawExt)) return rawExt;
    return mimeExt;
  }
  if (ALLOWED_DOC_EXTS.includes(rawExt)) return rawExt;
  return '';
}

function resolveSafeMediaExtension(originalname, mimetype) {
  const rawExt = path.extname(String(originalname || '')).toLowerCase();
  const mime = String(mimetype || '').toLowerCase();
  const mimeExt = MIME_TO_EXT[mime] || '';
  if (mimeExt && (ALLOWED_IMAGE_EXTS.includes(mimeExt) || ALLOWED_VIDEO_EXTS.includes(mimeExt))) {
    return mimeExt;
  }
  if (ALLOWED_IMAGE_EXTS.includes(rawExt) || ALLOWED_VIDEO_EXTS.includes(rawExt)) {
    return rawExt === '.jpeg' ? '.jpg' : rawExt;
  }
  return '';
}

function isVideoUploadFile(file) {
  const mime = String(file?.mimetype || '').toLowerCase();
  const ext = path.extname(String(file?.originalname || file?.filename || '')).toLowerCase();
  return ALLOWED_VIDEO_MIMES.includes(mime) || ALLOWED_VIDEO_EXTS.includes(ext);
}

function isImageUploadFile(file) {
  const mime = String(file?.mimetype || '').toLowerCase();
  const ext = path.extname(String(file?.originalname || file?.filename || '')).toLowerCase();
  return ALLOWED_IMAGE_MIMES.includes(mime) || ALLOWED_IMAGE_EXTS.includes(ext);
}

function cleanupUploadedFiles(files) {
  for (const f of files || []) {
    if (f?.path) {
      fs.unlink(f.path, () => {});
    }
  }
}

function createStorage(subfolder, { allowVideo = false } = {}) {
  const dest = getUploadSubdir(subfolder);
  fs.mkdirSync(dest, { recursive: true });
  return multer.diskStorage({
    destination: dest,
    filename: (req, file, cb) => {
      let ext = '';
      if (subfolder === 'documents') {
        ext = resolveSafeDocExtension(file.originalname, file.mimetype);
      } else if (allowVideo) {
        ext = resolveSafeMediaExtension(file.originalname, file.mimetype);
      } else {
        const mime = String(file.mimetype || '').toLowerCase();
        if (ALLOWED_IMAGE_MIMES.includes(mime)) {
          ext = MIME_TO_EXT[mime] || '';
        }
      }
      if (!ext) {
        return cb(new Error('Unrecognized file type'), false);
      }
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    }
  });
}

function fileFilter(req, file, cb) {
  if (ALLOWED_IMAGE_MIMES.includes(String(file.mimetype || '').toLowerCase())) {
    cb(null, true);
  } else {
    cb(new Error('Only image files (JPEG, PNG, GIF, WebP) are allowed'), false);
  }
}

function mediaFileFilter(req, file, cb) {
  const safeExt = resolveSafeMediaExtension(file.originalname, file.mimetype);
  if (safeExt && (isImageUploadFile(file) || isVideoUploadFile(file))) {
    cb(null, true);
  } else {
    cb(new Error('Only image files (JPEG, PNG, GIF, WebP) or video files (MP4, WebM, MOV, M4V, OGV, MKV) are allowed'), false);
  }
}

function documentFileFilter(req, file, cb) {
  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  const safeExt = resolveSafeDocExtension(file.originalname, file.mimetype);
  if (safeExt && (ALLOWED_DOC_MIMES.includes(file.mimetype) || ALLOWED_DOC_EXTS.includes(ext))) {
    cb(null, true);
  } else {
    cb(new Error('File type not allowed. Accepted: PDF, DOC, DOCX, XLS, XLSX, CSV, PPT, PPTX, TXT, Archives, and images.'), false);
  }
}

/**
 * Enforces post-level media quotas after Multer stores files:
 * up to MAX_POST_IMAGES (20) pictures and up to MAX_VIDEO_BYTES (500MB) of video per post.
 */
function validatePostMedia(req, res, next) {
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) return next();

  const imageFiles = [];
  const videoFiles = [];
  for (const f of files) {
    if (isVideoUploadFile(f)) videoFiles.push(f);
    else imageFiles.push(f);
  }

  if (imageFiles.length > MAX_POST_IMAGES) {
    cleanupUploadedFiles(files);
    return res.status(400).json({ error: `Maximum of ${MAX_POST_IMAGES} images allowed per post.` });
  }

  const totalVideoBytes = videoFiles.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
  if (totalVideoBytes > MAX_VIDEO_BYTES) {
    cleanupUploadedFiles(files);
    return res.status(413).json({ error: `Video upload limit is ${MAX_VIDEO_MB}MB per post.` });
  }

  return next();
}

function createPostMediaUploader(subfolder, fieldName = 'images') {
  const uploader = multer({
    storage: createStorage(subfolder, { allowVideo: true }),
    fileFilter: mediaFileFilter,
    limits: {
      fileSize: MAX_VIDEO_BYTES,
      files: MAX_POST_MEDIA_FILES,
    },
  });
  return [uploader.array(fieldName, MAX_POST_MEDIA_FILES), validatePostMedia];
}

const limits = { fileSize: 10 * 1024 * 1024 }; // 10MB for single avatars / system / page images

const uploadProfile = multer({ storage: createStorage('profiles'), fileFilter, limits });
const uploadAnnouncement = multer({ storage: createStorage('announcements', { allowVideo: true }), fileFilter: mediaFileFilter, limits: { fileSize: MAX_VIDEO_BYTES, files: MAX_POST_MEDIA_FILES } });
const uploadLostFound = multer({ storage: createStorage('lostfound', { allowVideo: true }), fileFilter: mediaFileFilter, limits: { fileSize: MAX_VIDEO_BYTES, files: MAX_POST_MEDIA_FILES } });
const uploadEvent = multer({ storage: createStorage('events', { allowVideo: true }), fileFilter: mediaFileFilter, limits: { fileSize: MAX_VIDEO_BYTES, files: MAX_POST_MEDIA_FILES } });
const uploadFeedback = multer({ storage: createStorage('feedback', { allowVideo: true }), fileFilter: mediaFileFilter, limits: { fileSize: MAX_VIDEO_BYTES, files: MAX_POST_MEDIA_FILES } });

const uploadAnnouncementMedia = createPostMediaUploader('announcements', 'images');
const uploadEventMedia = createPostMediaUploader('events', 'images');
const uploadFeedbackMedia = createPostMediaUploader('feedback', 'images');
const uploadLostFoundMedia = createPostMediaUploader('lostfound', 'images');

const uploadDocument = multer({
  storage: createStorage('documents'),
  fileFilter: documentFileFilter,
  limits: { fileSize: MAX_DOCUMENT_BYTES }
});
const uploadDocumentChunk = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DOC_CHUNK_SIZE_BYTES + 1024 * 1024 }
});
const uploadSystem = multer({ storage: createStorage('system'), fileFilter, limits });

// CSV upload — uses memory storage (no file kept on disk, we parse and discard)
function csvFileFilter(req, file, cb) {
  const ok = file.mimetype === 'text/csv' ||
             file.mimetype === 'application/vnd.ms-excel' ||
             file.mimetype === 'text/plain' ||
             file.originalname.toLowerCase().endsWith('.csv');
  if (ok) cb(null, true);
  else cb(new Error('Only CSV files are allowed. Save your Excel sheet as CSV (File -> Save As -> CSV).'), false);
}
const uploadCsv = multer({ storage: multer.memoryStorage(), fileFilter: csvFileFilter, limits: { fileSize: 2 * 1024 * 1024 } }); // 2MB

function pdfMemoryFileFilter(req, file, cb) {
  const mime = String(file.mimetype || '').toLowerCase();
  const name = String(file.originalname || '').toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    cb(null, true);
  } else {
    cb(new Error('Only PDF (.pdf) files are allowed.'), false);
  }
}
const uploadPdfMemory = multer({ storage: multer.memoryStorage(), fileFilter: pdfMemoryFileFilter, limits: { fileSize: 15 * 1024 * 1024 } }); // 15MB
const uploadResumePdf = uploadPdfMemory;
const uploadPages = multer({ storage: createStorage('pages'), fileFilter, limits });

module.exports = {
  uploadAnnouncement,
  uploadLostFound,
  uploadEvent,
  uploadFeedback,
  uploadAnnouncementMedia,
  uploadEventMedia,
  uploadFeedbackMedia,
  uploadLostFoundMedia,
  validatePostMedia,
  isVideoUploadFile,
  isImageUploadFile,
  uploadDocument,
  uploadDocumentChunk,
  uploadCsv,
  uploadPdfMemory,
  uploadResumePdf,
  uploadProfile,
  uploadSystem,
  uploadPages,
  MAX_POST_IMAGES,
  MAX_VIDEO_MB,
  MAX_VIDEO_BYTES,
  MAX_POST_MEDIA_FILES,
  MAX_DOCUMENT_MB,
  MAX_DOCUMENT_BYTES,
  DOC_CHUNK_SIZE_BYTES,
  DOC_CHUNK_THRESHOLD_BYTES,
  resolveSafeDocExtension,
  resolveSafeMediaExtension,
  ALLOWED_DOC_MIMES,
  ALLOWED_DOC_EXTS,
  ALLOWED_VIDEO_MIMES,
  ALLOWED_VIDEO_EXTS,
};
