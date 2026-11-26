const express = require('express');
const path = require('path');
const fs = require('fs');
const { pool } = require('../db');
const { requireAuth, verifyCsrf, flash } = require('../middleware');
const { UPLOAD_DIR, MAX_FILE_MB, MAX_FILES, INLINE_TYPES, acceptFiles, removeFiles, cleanupRequestFiles } = require('../uploads');

const router = express.Router();
router.use(requireAuth);

const KINDS = ['task', 'note', 'diary'];
const KIND_LABELS = { task: 'Task', note: 'Note', diary: 'Diary' };
const INLINE_LIST = [...INLINE_TYPES];

const today = () => new Date().toISOString().slice(0, 10);

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
}

// Read + validate the entry form. Returns { values, error }.
function readForm(body) {
  const kind = KINDS.includes(body.kind) ? body.kind : 'note';
  const values = {
    kind,
    title: String(body.title || '').trim().slice(0, 200),
    body: String(body.body || '').slice(0, 100000),
    done: kind === 'task' && body.done === 'on',
    entry_date: kind === 'diary' ? String(body.entry_date || '') : null,
  };
  if (kind === 'diary') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.entry_date) || isNaN(Date.parse(values.entry_date))) {
      values.entry_date = today();
    }
    if (!values.title) values.title = 'Diary – ' + values.entry_date;
  }
  const error = values.title ? null : 'Please give it a title.';
  return { values, error };
}

async function insertAttachments(client, entryId, userId, files) {
  for (const f of files) {
    await client.query(
      `INSERT INTO attachments (entry_id, user_id, original_name, stored_name, mime_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [entryId, userId, f.originalname.slice(0, 255), f.filename, f.mimetype || 'application/octet-stream', f.size]
    );
  }
}

async function getEntry(id, userId) {
  const { rows } = await pool.query('SELECT * FROM entries WHERE id = $1 AND user_id = $2', [id, userId]);
  return rows[0] || null;
}

function renderForm(res, { entry, values, error, status = 200 }) {
  res.status(status).render('entry-form', {
    entry, values, error, KINDS, KIND_LABELS, MAX_FILE_MB, MAX_FILES,
  });
}

// ---------- list ----------
router.get('/', async (req, res, next) => {
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : '';
  const q = String(req.query.q || '').trim().slice(0, 100);

  const params = [req.session.userId, INLINE_LIST];
  let where = 'e.user_id = $1';
  if (kind) {
    params.push(kind);
    where += ` AND e.kind = $${params.length}`;
  }
  if (q) {
    params.push('%' + q.replace(/[\\%_]/g, '\\$&') + '%');
    where += ` AND (e.title ILIKE $${params.length} OR e.body ILIKE $${params.length})`;
  }
  const order =
    kind === 'task' ? 'e.done ASC, e.created_at DESC' :
    kind === 'diary' ? 'e.entry_date DESC, e.created_at DESC' :
    'e.created_at DESC';

  try {
    const { rows: entries } = await pool.query(
      `SELECT e.*,
              (SELECT count(*) FROM attachments a WHERE a.entry_id = e.id)::int AS file_count,
              (SELECT a.id FROM attachments a
                 WHERE a.entry_id = e.id AND a.mime_type = ANY($2)
                 ORDER BY a.id LIMIT 1) AS thumb_id
         FROM entries e
        WHERE ${where}
        ORDER BY ${order}
        LIMIT 500`,
      params
    );
    const { rows: counts } = await pool.query(
      'SELECT kind, count(*)::int AS n FROM entries WHERE user_id = $1 GROUP BY kind',
      [req.session.userId]
    );
    const totals = { task: 0, note: 0, diary: 0 };
    counts.forEach((c) => (totals[c.kind] = c.n));
    res.render('index', { entries, kind, q, totals, KIND_LABELS });
  } catch (err) {
    next(err);
  }
});

// ---------- create ----------
router.get('/entries/new', (req, res) => {
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : 'note';
  renderForm(res, {
    entry: null,
    values: { kind, title: '', body: '', done: false, entry_date: today() },
    error: null,
  });
});

router.post('/entries', acceptFiles('files'), async (req, res, next) => {
  const { values, error } = readForm(req.body);
  if (error) {
    cleanupRequestFiles(req);
    return renderForm(res, { entry: null, values, error, status: 400 });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO entries (user_id, kind, title, body, done, entry_date)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [req.session.userId, values.kind, values.title, values.body, values.done, values.entry_date]
    );
    await insertAttachments(client, rows[0].id, req.session.userId, req.files || []);
    await client.query('COMMIT');
    flash(req, 'ok', `${KIND_LABELS[values.kind]} saved.`);
    res.redirect('/entries/' + rows[0].id);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    cleanupRequestFiles(req);
    next(err);
  } finally {
    client.release();
  }
});

// ---------- view ----------
router.get('/entries/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return next();
  try {
    const entry = await getEntry(id, req.session.userId);
    if (!entry) return next();
    const { rows: files } = await pool.query(
      'SELECT * FROM attachments WHERE entry_id = $1 ORDER BY id',
      [id]
    );
    const images = files.filter((f) => INLINE_TYPES.has(f.mime_type));
    const others = files.filter((f) => !INLINE_TYPES.has(f.mime_type));
    res.render('entry', { entry, images, others, KIND_LABELS });
  } catch (err) {
    next(err);
  }
});

// ---------- edit ----------
router.get('/entries/:id/edit', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return next();
  try {
    const entry = await getEntry(id, req.session.userId);
    if (!entry) return next();
    renderForm(res, { entry, values: entry, error: null });
  } catch (err) {
    next(err);
  }
});

router.post('/entries/:id', acceptFiles('files'), async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) {
    cleanupRequestFiles(req);
    return next();
  }
  const client = await pool.connect();
  try {
    const { rows: found } = await client.query(
      'SELECT * FROM entries WHERE id = $1 AND user_id = $2', [id, req.session.userId]
    );
    if (!found[0]) {
      cleanupRequestFiles(req);
      return next();
    }
    const { values, error } = readForm(req.body);
    if (error) {
      cleanupRequestFiles(req);
      return renderForm(res, { entry: found[0], values, error, status: 400 });
    }
    await client.query('BEGIN');
    await client.query(
      `UPDATE entries SET kind = $1, title = $2, body = $3, done = $4, entry_date = $5, updated_at = now()
        WHERE id = $6 AND user_id = $7`,
      [values.kind, values.title, values.body, values.done, values.entry_date, id, req.session.userId]
    );
    await insertAttachments(client, id, req.session.userId, req.files || []);
    await client.query('COMMIT');
    flash(req, 'ok', 'Changes saved.');
    res.redirect('/entries/' + id);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    cleanupRequestFiles(req);
    next(err);
  } finally {
    client.release();
  }
});

// ---------- quick actions ----------
router.post('/entries/:id/toggle', verifyCsrf, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return next();
  try {
    await pool.query(
      `UPDATE entries SET done = NOT done, updated_at = now()
        WHERE id = $1 AND user_id = $2 AND kind = 'task'`,
      [id, req.session.userId]
    );
    res.redirect(safeBack(req, '/?kind=task'));
  } catch (err) {
    next(err);
  }
});

router.post('/entries/:id/delete', verifyCsrf, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return next();
  try {
    const { rows } = await pool.query(
      `DELETE FROM attachments WHERE entry_id = $1 AND user_id = $2 RETURNING stored_name`,
      [id, req.session.userId]
    );
    const { rowCount } = await pool.query('DELETE FROM entries WHERE id = $1 AND user_id = $2', [id, req.session.userId]);
    removeFiles(rows.map((r) => r.stored_name));
    if (!rowCount) return next();
    flash(req, 'ok', 'Deleted.');
    res.redirect('/');
  } catch (err) {
    next(err);
  }
});

// ---------- attachments ----------
router.get('/files/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return next();
  try {
    const { rows } = await pool.query(
      'SELECT * FROM attachments WHERE id = $1 AND user_id = $2', [id, req.session.userId]
    );
    const file = rows[0];
    if (!file) return next();
    const filePath = path.join(UPLOAD_DIR, file.stored_name);
    if (!fs.existsSync(filePath)) return next();

    res.set('Cache-Control', 'private, max-age=3600');
    if (INLINE_TYPES.has(file.mime_type) && req.query.download === undefined) {
      res.type(file.mime_type);
      return res.sendFile(filePath);
    }
    res.download(filePath, file.original_name);
  } catch (err) {
    next(err);
  }
});

router.post('/files/:id/delete', verifyCsrf, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return next();
  try {
    const { rows } = await pool.query(
      'DELETE FROM attachments WHERE id = $1 AND user_id = $2 RETURNING entry_id, stored_name',
      [id, req.session.userId]
    );
    if (!rows[0]) return next();
    removeFiles([rows[0].stored_name]);
    flash(req, 'ok', 'File removed.');
    res.redirect('/entries/' + rows[0].entry_id);
  } catch (err) {
    next(err);
  }
});

// Only redirect back to pages on this site.
function safeBack(req, fallback) {
  const back = String(req.body.back || '');
  return back.startsWith('/') && !/^\/[\/\\]/.test(back) ? back : fallback;
}

module.exports = router;
