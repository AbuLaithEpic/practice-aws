const path = require('path');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const { pool, initSchema } = require('./db');
const { locals } = require('./middleware');

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16) {
  console.error('SESSION_SECRET must be set to a long random string (see .env.example).');
  process.exit(1);
}

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
if (isProd) app.set('trust proxy', 1); // behind a load balancer / nginx on AWS

app.use(helmet());
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

app.use(
  session({
    name: 'sid',
    store: new PgSession({ pool, createTableIfMissing: true }), // sessions live in Postgres too
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd && process.env.COOKIE_SECURE !== 'false',
      maxAge: 1000 * 60 * 60 * 24 * 14, // 14 days
    },
  })
);
app.use(locals);

app.use(require('./routes/auth'));
app.use(require('./routes/entries'));

app.use((req, res) => {
  res.status(404).render('error', { message: 'Page not found.' });
});

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).render('error', { message: 'Something went wrong. Please try again.' });
});

initSchema()
  .then(() => {
    app.listen(PORT, () => console.log(`App running at http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error('Could not connect to Postgres / create tables:\n ', err.message);
    process.exit(1);
  });
