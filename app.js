'use strict'; require('dotenv').config();

// Load local environment values before app clients and middleware initialize.
// Core modules resolve stable project paths and provide a non-persistent
// development-only session secret when an environment secret is not configured.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
// Import the Turso-backed session store alongside the shared database client.
const db = require('./db/client');
const TursoSessionStore = require('./db/sessionStore');
const papersRouter = require('./routes/papers');
const panelRouter = require('./routes/panel');
const forumRouter = require('./routes/forum');
// Replace the former auth placeholder with functional session routes.
const authRouter = require('./routes/auth');
// Scholar profiles replace the final requested feature placeholder.
const profileRouter = require('./routes/profile');
const homeController = require('./controllers/homeController');

// Shared taxonomy supplies dropdowns and filter controls to every EJS response.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS,
  MATERIAL_CATEGORIES
} = require('./config/taxonomy');

const ARCHIVE_NAME = 'La Codex Agham';
const INSTITUTION_NAME = 'the Kamay Agenda';

// Validate the local archive before relying on its fallback client; cloud mode
// is selected by db/client.js only when both real Turso credentials are present.
const databasePath = path.join(__dirname, 'db', 'archive.db');
const usesTurso = Boolean(
  process.env.TURSO_DATABASE_URL &&
  process.env.TURSO_AUTH_TOKEN &&
  process.env.TURSO_DATABASE_URL !== 'libsql://your-db-name.turso.io' &&
  process.env.TURSO_AUTH_TOKEN !== 'your_turso_auth_token_here'
);
if (!usesTurso && !fs.existsSync(databasePath)) {
  throw new Error('Database not found. Run `node db/init.js` before starting the app.');
}

// Production sessions require an explicit secret; local development receives
// a fresh process-only secret so no credential is committed to source control.
const isProduction = process.env.NODE_ENV === 'production';
const configuredSessionSecret = process.env.SESSION_SECRET;
if (isProduction && configuredSessionSecret && configuredSessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters when configured in production.');
}

let sessionSecret = configuredSessionSecret;
if (!sessionSecret) {
  sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn(
    'SESSION_SECRET is unset; using an ephemeral secret. Configure a stable secret for persistent sessions.'
  );
}

// Configure Express, EJS, and the shared asynchronous libSQL connection.
const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.db = db;

// Serve public assets and legacy local uploads; new files are served from Blob URLs.
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Parse URL-encoded/JSON requests here; upload routes use Multer for multipart forms.
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

// Trust Vercel's reverse proxy headers so secure session cookies are sent over HTTPS.
app.set('trust proxy', 1);

// Configure signed, HTTP-only sessions; the built-in MemoryStore is scaffold-only
// and must be replaced with a persistent store before multi-process deployment.

// Configure Express sessions to persist in Turso instead of volatile container memory.
app.use(session({
  name: 'archive.sid',
  store: new TursoSessionStore(db),
  secret: sessionSecret,
  proxy: true,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 24 * 60 * 60 * 1000
  }
}));

//
app.set('trust proxy', 1);

// Populate branding, session identity, and taxonomy locals for all EJS templates.
app.use((req, res, next) => {
  res.locals.archiveName = ARCHIVE_NAME;
  res.locals.institutionName = INSTITUTION_NAME;
  res.locals.currentUser = req.session.user || null;
  res.locals.academicSubjects = ACADEMIC_SUBJECTS;
  res.locals.olympiads = INTERNATIONAL_OLYMPIADS;
  res.locals.materialCategories = MATERIAL_CATEGORIES;
  next();
});

// Temporary routers return an explicit 501 response until route modules are built.
function createPlaceholderRouter(routeName) {
  const router = express.Router();

  router.use((req, res) => {
    res.status(501).type('text/plain').send(`${routeName} routes are not implemented yet.`);
  });

  return router;
}

// Mount each modular feature area so its placeholder can later be replaced with
// the corresponding router without changing the app's public URL structure.
const routeMounts = [
  ['/papers', 'papers']
];

// Mount functional homepage, paper, panel, forum, auth, and profile routes before placeholders.
app.get('/', homeController.showHome);
app.use(papersRouter);
app.use('/panel', panelRouter);
app.use('/forum', forumRouter);
app.use('/auth', authRouter);
app.use('/scholar', profileRouter);

for (const [mountPath, routeName] of routeMounts) {
  app.use(mountPath, createPlaceholderRouter(routeName));
}

// Keep the homepage placeholder exact so it does not intercept other routes.
app.all('/', (req, res) => {
  res.status(501).type('text/plain').send('Home route is not implemented yet.');
});

// Return an explicit not-found response for paths outside the mounted features.
app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found.');
});

// Centralize database/network failures from async route handlers without
// exposing internal error details to public clients.
app.use((error, req, res, next) => {
  const errorDetails = error instanceof Error ? error.stack : String(error);
  console.error(`Unhandled Express error:\n${errorDetails}`);
  if (res.headersSent) {
    return next(error);
  }
  return res.status(500).type('text/plain').send('The request could not be completed.');
});

// Bind on every network interface so browsers outside the loopback interface
// can reach the local server; Vercel imports the Express app without a listener.
const PORT = process.env.PORT || 3001;
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

// Export the Express application for Vercel's native serverless adapter.
module.exports = app;
