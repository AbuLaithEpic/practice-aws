const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { verifyCsrf } = require('../middleware');

const router = express.Router();

function logIn(req, user, cb) {
  // New session id on login (prevents session fixation).
  req.session.regenerate((err) => {
    if (err) return cb(err);
    req.session.userId = user.id;
    req.session.userEmail = user.email;
    req.session.save(cb);
  });
}

router.get('/register', (req, res) => {
  if (req.session.userId) return res.redirect('/');
  res.render('register', { error: null, email: '' });
});

router.post('/register', verifyCsrf, async (req, res, next) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  const fail = (error) => res.status(400).render('register', { error, email });
  if (!/^\S+@\S+\.\S+$/.test(email)) return fail('Please enter a valid email.');
  if (password.length < 8) return fail('Password must be at least 8 characters.');

  try {
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [email, hash]
    );
    logIn(req, rows[0], (err) => (err ? next(err) : res.redirect('/')));
  } catch (err) {
    if (err.code === '23505') return fail('An account with that email already exists.');
    next(err);
  }
});

router.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect('/');
  res.render('login', { error: null, email: '' });
});

router.post('/login', verifyCsrf, async (req, res, next) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  try {
    const { rows } = await pool.query('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
    const user = rows[0];
    const ok = user && (await bcrypt.compare(password, user.password_hash));
    if (!ok) {
      return res.status(401).render('login', { error: 'Wrong email or password.', email });
    }
    logIn(req, user, (err) => (err ? next(err) : res.redirect('/')));
  } catch (err) {
    next(err);
  }
});

router.post('/logout', verifyCsrf, (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sid');
    res.redirect('/login');
  });
});

module.exports = router;
