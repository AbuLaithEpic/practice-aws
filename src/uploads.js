const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { csrfOk, csrfFailed } = require('./middleware');

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const MAX_FILE_MB = Number(process.env.MAX_FILE_MB || 10);
const MAX_FILES = 10;

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    // Random name on disk; the real name is kept in the database.
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
      cb(null, crypto.randomUUID() + ext);
    },
  }),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: MAX_FILES },
});

function removeFiles(storedNames) {
  for (const name of storedNames) {
    fs.unlink(path.join(UPLOAD_DIR, name), () => {});
  }
}

function cleanupRequestFiles(req) {
  removeFiles((req.files || []).map((f) => f.filename));
}

// multer + CSRF check, deleting any saved files if something goes wrong.
function acceptFiles(fieldName) {
  const parse = upload.array(fieldName, MAX_FILES);
  return (req, res, next) => {
    parse(req, res, (err) => {
      if (err) {
        cleanupRequestFiles(req);
        if (err instanceof multer.MulterError) {
          const msg =
            err.code === 'LIMIT_FILE_SIZE' ? `Each file must be ${MAX_FILE_MB} MB or smaller.` :
            err.code === 'LIMIT_FILE_COUNT' ? `You can upload at most ${MAX_FILES} files at once.` :
            'Upload failed: ' + err.message;
          return res.status(400).render('error', { message: msg });
        }
        return next(err);
      }
      if (!csrfOk(req)) {
        cleanupRequestFiles(req);
        return csrfFailed(res);
      }
      next();
    });
  };
}

// Images that are safe for the browser to show inline (no SVG: it can carry scripts).
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

module.exports = {
  UPLOAD_DIR,
  MAX_FILE_MB,
  MAX_FILES,
  INLINE_TYPES,
  acceptFiles,
  removeFiles,
  cleanupRequestFiles,
};
