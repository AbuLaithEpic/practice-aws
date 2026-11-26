# My Journal

A simple website where people sign up, log in and keep their own **tasks**, **notes** and **diary entries**, with **images and file attachments**. Data is stored in **PostgreSQL**.

- Node.js + Express, server-rendered pages (EJS): no frontend build step
- PostgreSQL holds users, entries, attachment info and login sessions
- Uploaded files are saved in the `uploads/` folder, under random names
- Passwords are hashed with bcrypt. Forms have CSRF protection. Each user can only see and download their own files.

## Run it locally

1. Create a database (one time):
   ```
   psql -U postgres -c "CREATE DATABASE myjournal"
   ```
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL` and `SESSION_SECRET`.
   If your password contains special characters like `@`, URL-encode them (`@` → `%40`).
3. Install and start:
   ```
   npm install
   npm start        # or: npm run dev  (restarts on code changes)
   ```
4. Open http://localhost:3000 and create an account.

The tables are created automatically on startup (see [src/schema.sql](src/schema.sql)).

## Project layout

```
src/
  server.js          app setup, sessions, security headers
  db.js              Postgres connection + runs schema.sql
  schema.sql         tables: users, entries, attachments
  middleware.js      login check, CSRF, helpers for templates
  uploads.js         file upload handling (multer)
  routes/auth.js     register / login / logout
  routes/entries.js  list, create, view, edit, delete, files
views/               EJS page templates
public/              CSS + a tiny bit of JS
uploads/             uploaded files (git-ignored)
```

## Settings (.env)

| Variable         | What it does                                              |
|------------------|-----------------------------------------------------------|
| `DATABASE_URL`   | `postgres://user:password@host:5432/dbname`               |
| `DATABASE_SSL`   | `true` for AWS RDS / hosted Postgres                      |
| `SESSION_SECRET` | long random string used to sign login cookies             |
| `PORT`           | default `3000`                                            |
| `UPLOAD_DIR`     | where files are saved, default `uploads`                  |
| `MAX_FILE_MB`    | max size per file, default `10`                           |
| `NODE_ENV`       | set to `production` when deployed (enables secure cookies) |

## Deploying to AWS (later)

- **Database:** create an RDS PostgreSQL instance, put its URL in `DATABASE_URL`, and set `DATABASE_SSL=true`.
- **App:** run it on EC2 or Elastic Beanstalk with `NODE_ENV=production`, behind HTTPS (load balancer or nginx).
  Secure cookies need HTTPS. If you're testing over plain HTTP, also set `COOKIE_SECURE=false`.
- **Files:** `uploads/` lives on the server's disk, so it is lost if the instance is replaced and isn't shared across instances.
  For anything beyond one server, move file storage to S3 (only [src/uploads.js](src/uploads.js) and the `/files/:id` route need to change).
