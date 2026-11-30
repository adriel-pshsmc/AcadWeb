# La Codex Agham

La Codex Agham is an academic and Olympiad reviewer archive with a collaborative problem-solving forum for PSHS-MC scholars. It is crafted by Adriel of the Kamay Agenda.

## Features

- Search and browse academic reviewers, Olympiad materials, and active problem threads.
- Publish manuscripts immediately with optional document, audio/video, and thumbnail uploads.
- Submit peer reviews and receive optional panel accreditation; every public deposit earns 2 maker points, with the larger category bonus on accreditation.
- Maker totals remain 15/25/10 by material category: 2 points on publication and 13/23/8 additional points on accreditation.
- Discuss standalone problems by discipline, attach photos to threads and replies, and mark verified solutions.
- Confirm new accounts by email; maintain public scholar profiles with custom affiliations, subject interests, and an editable research bio.
- Authors can delete their own threads and replies; administrators and panel members can moderate forum content.
- Use public anonymity while retaining private account ownership and revision rights.

## Technology

The application uses Express.js, EJS server-rendered pages, Bulma, vanilla JavaScript, `@libsql/client`, `express-session`, Multer memory storage, and Vercel Blob. Local development can use SQLite through libSQL; production deployments use Turso.

## Local development

1. Install Node.js and npm.
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env` and set the values for your environment.
4. Initialize the empty database with `npm run init-db`.
5. Start the server with `npm run dev`.

The server listens on `PORT`, or port `3001` when `PORT` is unset. The example environment file sets `PORT=3000`.

### Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | Local HTTP port; defaults to `3001` in the app. |
| `SESSION_SECRET` | Secret used to sign session cookies. Set a stable, long value. |
| `EMAIL_VERIFICATION_SECRET` | Separate stable secret (at least 32 characters) used to hash short-lived registration codes. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | SMTP connection and sender settings for registration verification email. User/password may both be omitted for a trusted relay. |
| `TURSO_DATABASE_URL` | Turso database URL. |
| `TURSO_AUTH_TOKEN` | Authentication token paired with the Turso URL. |
| `BLOB_READ_WRITE_TOKEN` | Authorizes document, media, thumbnail, and image uploads to Vercel Blob. |

New registrations remain pending until the six-digit email code is confirmed. Codes expire after 10 minutes, allow five attempts, and can be resent once per minute. Configure SMTP and a stable `EMAIL_VERIFICATION_SECRET` before enabling registration; the example values do not send mail. Existing accounts are preserved by the additive schema migration.

**Database target:** `npm run init-db` initializes the local `db/archive.db` when Turso credentials are unset or left at their example placeholders. If both `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are configured, it initializes that remote Turso database instead. Initialization creates the schema and application title/badge catalogs without creating sample accounts or activity. It preserves existing user data and recalculates existing standings; it does not rename or drop schema columns.

**Destructive reset:** A separate reset command is available and is never run by `npm run init-db`. To clear the local database, run `npm run reset-db -- --local --confirm`. This deletes all user accounts, pending registrations, papers, reviews, panel evaluations, threads, comments, and user badge awards while preserving the schema and catalogs. To target Turso, run `npm run reset-db -- --turso --confirm-turso <configured-database-host>`; the typed host must exactly match `TURSO_DATABASE_URL`. Back up the database and verify the target before either reset.

New file uploads use Vercel Blob and require `BLOB_READ_WRITE_TOKEN`. Local uploads are held in memory before they are sent to Blob; they are not persisted to the application filesystem. Paper, thread, and reply images accept JPEG, PNG, or WebP, with a combined 4 MiB upload cap and a finite limit of 64 images per submission to keep serverless multipart handling bounded.

The `users.is_admin` flag is additive and defaults to `0`. To provision an administrator, run a prepared update against the intended database after the account exists, for example:

```sql
UPDATE users SET is_admin = 1 WHERE username = ?;
```

Only panel-member accounts or accounts with `is_admin = 1` can moderate other scholars' forum posts. Authors can always delete their own threads and replies.

## Vercel deployment

Configure `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `SESSION_SECRET`, `EMAIL_VERIFICATION_SECRET`, SMTP settings, and `BLOB_READ_WRITE_TOKEN` in the Vercel project environment. `vercel.json` routes requests to the exported Express app and bundles the EJS views and public assets. Use stable secrets and a shared session store for production sessions.

New databases open with no student or committee accounts and no repository/forum activity. Scholars and committee members must be real accounts created through the application's normal account-management workflow.
