'use strict';

// Core modules resolve stable project paths and provide a non-persistent
// development-only session secret when an environment secret is not configured.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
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

// Open only the database created by db/init.js; fail with setup guidance rather
// than silently creating a new empty database when initialization was skipped.
const databasePath = path.join(__dirname, 'db', 'archive.db');
if (!fs.existsSync(databasePath)) {
  throw new Error('Database not found. Run `node db/init.js` before starting the app.');
}

const db = new Database(databasePath);
db.pragma('foreign_keys = ON');

// Production sessions require an explicit secret; local development receives
// a fresh process-only secret so no credential is committed to source control.
const isProduction = process.env.NODE_ENV === 'production';
const configuredSessionSecret = process.env.SESSION_SECRET;
if (isProduction && (!configuredSessionSecret || configuredSessionSecret.length < 32)) {
  throw new Error('Set SESSION_SECRET to at least 32 characters before production startup.');
}

let sessionSecret = configuredSessionSecret;
if (!sessionSecret) {
  sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET is unset; using a temporary local-development session secret.');
}

// Configure Express, EJS, and the shared SQLite connection for route modules.
const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.db = db;

// Static assets and uploaded public archive files are served from their dedicated
// directories; upload routes remain responsible for storage validation.
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Parse URL-encoded/JSON requests here; upload routes use Multer for multipart forms.
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

// Configure signed, HTTP-only sessions; the built-in MemoryStore is scaffold-only
// and must be replaced with a persistent store before multi-process deployment.
app.use(session({
  name: 'archive.sid',
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: 24 * 60 * 60 * 1000
  }
}));

// Populate branding, session identity, and taxonomy locals for all EJS templates.
app.use((req, res, next) => {
  res.locals.archiveName = '[ARCHIVE_NAME]';
  res.locals.institutionName = '[INSTITUTION_NAME]';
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

// Direct execution starts the scaffold server; importing the module exposes app
// and db for future tests and route wiring without opening a listening port.
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  app.listen(port, () => {
    console.log(`Academic archive scaffold listening on port ${port}.`);
  });
}

// Export both the Express application and its shared database connection.
module.exports = {
  app,
  db
};
