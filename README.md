# La Codex Agham

La Codex Agham is an academic and Olympiad reviewer archive with a collaborative problem-solving forum for PSHS-MC scholars. It is crafted by Adriel of the Kamay Agenda.

## Features

- Search and browse academic reviewers, Olympiad materials, and active problem threads.
- Publish manuscripts immediately with optional document, audio/video, and thumbnail uploads.
- Submit peer reviews and receive optional panel accreditation; every public deposit earns 2 maker points, with the larger category bonus on accreditation.
- Maker totals remain 15/25/10 by material category: 2 points on publication and 13/23/8 additional points on accreditation.
- Discuss standalone problems by discipline and mark verified solutions.
- Use public anonymity while retaining private account ownership and revision rights.

## Technology

The application uses Express.js, EJS server-rendered pages, Bulma, vanilla JavaScript, `@libsql/client`, `express-session`, Multer memory storage, and Vercel Blob. Local development can use SQLite through libSQL; production deployments use Turso.

## Local development

1. Install Node.js and npm.
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env` and set the values for your environment.
4. Initialize the database with `npm run init-db`.
5. Start the server with `npm run dev`.

The server listens on `PORT`, or port `3001` when `PORT` is unset. The example environment file sets `PORT=3000`.

### Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | Local HTTP port; defaults to `3001` in the app. |
| `SESSION_SECRET` | Secret used to sign session cookies. Set a stable, long value. |
| `TURSO_DATABASE_URL` | Turso database URL. |
| `TURSO_AUTH_TOKEN` | Authentication token paired with the Turso URL. |
| `BLOB_READ_WRITE_TOKEN` | Authorizes document, media, and thumbnail uploads to Vercel Blob. |

**Database target:** `npm run init-db` initializes the local `db/archive.db` when Turso credentials are unset or left at their example placeholders. If both `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are configured, it initializes and seeds that remote Turso database instead. It also refreshes seeded title descriptions and recomputes maker standings for existing users under the publication/accreditation point split; it does not rename or drop schema columns. Confirm the target before running the command.

New file uploads use Vercel Blob and require `BLOB_READ_WRITE_TOKEN`. Local uploads are held in memory before they are sent to Blob; they are not persisted to the application filesystem.

## Vercel deployment

Configure `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `SESSION_SECRET`, and `BLOB_READ_WRITE_TOKEN` in the Vercel project environment. `vercel.json` routes requests to the exported Express app and bundles the EJS views and public assets. Use a stable session secret and a shared session store for production sessions.

The sample seed records retain their academic and training-group context; branding is supplied by the application and does not change account fields or database columns.
