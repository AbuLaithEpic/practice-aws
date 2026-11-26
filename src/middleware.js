const crypto = require('crypto');

// Accepts a Date or a 'YYYY-MM-DD' string.
function fmtDate(value) {
  if (!value) return '';
  const d = typeof value === 'string' ? new Date(value + 'T00:00:00') : value;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.redirect('/login');
  next();
}

// Gives every session a CSRF token and exposes it (plus the user) to templates.
function locals(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;
  res.locals.userEmail = req.session.userEmail || null;
  res.locals.currentUrl = req.originalUrl;
  res.locals.fmtDate = fmtDate;
  res.locals.fmtSize = fmtSize;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
}

// Must run AFTER the body is parsed (for file uploads, after multer).
function csrfOk(req) {
  const sent = String((req.body && req.body._csrf) || '');
  const expected = req.session.csrfToken || '';
  return (
    expected.length > 0 &&
    sent.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected))
  );
}

function csrfFailed(res) {
  res.status(403).render('error', { message: 'Form expired. Go back, refresh the page and try again.' });
}

function verifyCsrf(req, res, next) {
  if (!csrfOk(req)) return csrfFailed(res);
  next();
}

function flash(req, type, text) {
  req.session.flash = { type, text };
}

module.exports = { requireAuth, locals, verifyCsrf, csrfOk, csrfFailed, flash };
