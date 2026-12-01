'use strict'; require('dotenv').config();

// Load local environment values before opening a local or remote database client.
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@libsql/client');
const databaseClient = require('./client');
const { calculateMakerPoints } = require('../utils/pointsEngine');

// Keep the fallback path beside this initializer and support isolated test files.
const DEFAULT_DATABASE_PATH = path.join(__dirname, 'archive.db');
const SAMPLE_TURSO_URL = 'libsql://your-db-name.turso.io';
const SAMPLE_TURSO_TOKEN = 'your_turso_auth_token_here';
const PROOFREADER_POINTS_PER_REVIEW = 2;

// Separate prepared statements keep schema setup explicit and avoid sending
// multi-statement SQL through a single execute call.
const SCHEMA_STATEMENTS = [
  // User rows privately own deposits, reviews, threads, comments, and point totals.
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    batch_year INTEGER,
    affiliation TEXT,
    affiliations TEXT NOT NULL DEFAULT '[]',
    org_tags TEXT,
    subject_interests TEXT NOT NULL DEFAULT '[]',
    cv_bio TEXT,
    email_verified_at TEXT,
    role TEXT NOT NULL DEFAULT 'scholar' CHECK (role IN ('scholar', 'panel_member')),
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
    maker_points INTEGER NOT NULL DEFAULT 0 CHECK (maker_points >= 0),
    proofreader_points INTEGER NOT NULL DEFAULT 0 CHECK (proofreader_points >= 0),
    current_maker_title TEXT,
    current_proofreader_title TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,

  `CREATE TABLE IF NOT EXISTS pending_registrations (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    batch_year INTEGER NOT NULL,
    affiliation TEXT,
    affiliations TEXT NOT NULL DEFAULT '[]',
    org_tags TEXT NOT NULL DEFAULT '',
    subject_interests TEXT NOT NULL DEFAULT '[]',
    verification_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_sent_at INTEGER NOT NULL
  )`,



  // Papers publish immediately; review_status records optional accreditation state.
  `CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    abstract TEXT NOT NULL DEFAULT '',
    body_markdown TEXT NOT NULL DEFAULT '',
    track TEXT NOT NULL CHECK (track IN ('academic', 'olympiad')),
    category TEXT NOT NULL CHECK (
      category IN ('self_written_material', 'self_written_exam', 'solution_key')
    ),
    discipline TEXT NOT NULL,
    file_path TEXT,
    file_type TEXT,
    media_path TEXT,
    media_type TEXT,
    thumbnail_path TEXT,
    review_status TEXT NOT NULL DEFAULT 'pending_panel' CHECK (
      review_status IN ('pending_panel', 'qualified', 'needs_revision')
    ),
    panel_notes TEXT,
    revision_count INTEGER NOT NULL DEFAULT 0 CHECK (revision_count >= 0),
    is_anonymous INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
    anon_alias TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,

  // Peer reviews belong to a paper and a different user, enforced by application
  // validation; one review per user/paper is allowed.
  `CREATE TABLE IF NOT EXISTS peer_reviews (
    id INTEGER PRIMARY KEY,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    verdict TEXT NOT NULL CHECK (verdict IN ('positive', 'needs_revision')),
    rubric_accuracy INTEGER NOT NULL CHECK (rubric_accuracy BETWEEN 1 AND 5),
    rubric_clarity INTEGER NOT NULL CHECK (rubric_clarity BETWEEN 1 AND 5),
    feedback_markdown TEXT NOT NULL,
    is_helpful_verified INTEGER NOT NULL DEFAULT 0 CHECK (is_helpful_verified IN (0, 1)),
    is_anonymous INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
    anon_alias TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (paper_id, reviewer_id)
  )`,

  // Panel evaluations preserve the committee member, organization, rubric,
  // decision, and remarks that support a paper's accreditation status.
  `CREATE TABLE IF NOT EXISTS panel_evaluations (
    id INTEGER PRIMARY KEY,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    panelist_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    org_affiliation TEXT NOT NULL,
    score_rigor INTEGER NOT NULL CHECK (score_rigor BETWEEN 1 AND 5),
    score_clarity INTEGER NOT NULL CHECK (score_clarity BETWEEN 1 AND 5),
    score_originality INTEGER NOT NULL CHECK (score_originality BETWEEN 1 AND 5),
    decision TEXT NOT NULL CHECK (decision IN ('qualified', 'needs_revision')),
    remarks TEXT NOT NULL DEFAULT '',
    evaluated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (paper_id, panelist_id)
  )`,

  // Forum threads are standalone discussions; a paper upload is not required.
  `CREATE TABLE IF NOT EXISTS threads (
    id INTEGER PRIMARY KEY,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body_markdown TEXT NOT NULL,
    discipline TEXT NOT NULL,
    is_solved INTEGER NOT NULL DEFAULT 0 CHECK (is_solved IN (0, 1)),
    is_anonymous INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
    anon_alias TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,

// A comment targets exactly one paper or one thread and may nest under a parent comment.
  `CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    paper_id INTEGER REFERENCES papers(id) ON DELETE CASCADE,
    thread_id INTEGER REFERENCES threads(id) ON DELETE CASCADE,
    parent_comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    body_markdown TEXT NOT NULL,
    is_verified_solution INTEGER NOT NULL DEFAULT 0 CHECK (is_verified_solution IN (0, 1)),
    is_anonymous INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
    anon_alias TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((paper_id IS NOT NULL AND thread_id IS NULL) OR
           (paper_id IS NULL AND thread_id IS NOT NULL))
  )`,

  `CREATE INDEX IF NOT EXISTS comments_paper_id_idx ON comments(paper_id)`,
  `CREATE INDEX IF NOT EXISTS comments_parent_id_idx ON comments(parent_comment_id)`,

  // Blob-backed images can be attached to a paper, thread, or one comment.
  `CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY,
    uploader_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    paper_id INTEGER REFERENCES papers(id) ON DELETE CASCADE,
    thread_id INTEGER REFERENCES threads(id) ON DELETE CASCADE,
    comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    blob_url TEXT NOT NULL UNIQUE,
    content_type TEXT NOT NULL CHECK (
      content_type IN ('image/jpeg', 'image/png', 'image/webp')
    ),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (
      (paper_id IS NOT NULL AND thread_id IS NULL AND comment_id IS NULL) OR
      (paper_id IS NULL AND thread_id IS NOT NULL AND comment_id IS NULL) OR
      (paper_id IS NULL AND thread_id IS NULL AND comment_id IS NOT NULL)
    )
  )`,

  `CREATE INDEX IF NOT EXISTS attachments_paper_id_idx ON attachments(paper_id)`,
  `CREATE INDEX IF NOT EXISTS attachments_thread_id_idx ON attachments(thread_id)`,
  `CREATE INDEX IF NOT EXISTS attachments_comment_id_idx ON attachments(comment_id)`,

  // The maker and proofreader ladders remain separate, with their own thresholds
  // and perk descriptions rather than combining the two contribution types.
  `CREATE TABLE IF NOT EXISTS titles_catalog (
    id INTEGER PRIMARY KEY,
    track_type TEXT NOT NULL CHECK (track_type IN ('maker', 'proofreader')),
    min_points INTEGER NOT NULL CHECK (min_points >= 0),
    title_name TEXT NOT NULL,
    perks_description TEXT NOT NULL,
    badge_motif TEXT NOT NULL,
    UNIQUE (track_type, min_points),
    UNIQUE (track_type, title_name)
  )`,

  // Badges provide reusable catalog entries for user achievements.
  `CREATE TABLE IF NOT EXISTS badges (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    icon_motif TEXT NOT NULL
  )`,

  // The composite key prevents awarding the same badge to one user twice.
  `CREATE TABLE IF NOT EXISTS user_badges (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    badge_id INTEGER NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
    awarded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, badge_id)
  )`
];

// Production catalogs are configuration, not seeded user-generated content.
const TITLE_CATALOG = [
  ['maker', 10, 'Novice Scribe', 'Recognition for a first public deposit.', 'quill'],
  ['maker', 40, 'Archival Fellow', 'Priority showcase for accredited work.', 'laurel'],
  ['maker', 100, 'Laureate Compiler', 'Featured collection and maker distinction.', 'crown'],
  ['maker', 200, 'Grandmaster Polymath', 'Highest maker distinction and archive honors.', 'column'],
  ['proofreader', 20, 'Junior Errata Reader', 'A modest recognition for verified helpful reviews.', 'check'],
  ['proofreader', 60, 'Associate Copyeditor', 'A proofreader profile distinction.', 'scroll'],
  ['proofreader', 150, 'Senior Referee', 'Senior proofreader recognition.', 'seal']
];

const BADGE_CATALOG = [
  ['first-deposit', 'First Deposit', 'A first public reviewer deposit.', 'quill'],
  ['helpful-proofreader', 'Helpful Proofreader', 'A verified helpful peer review.', 'check'],
  ['panel-member', 'Panel Member', 'A committee member profile marker.', 'laurel']
];

// Seed only application catalogs; users and all community content start empty.
async function seedCatalogs(db) {
  for (const title of TITLE_CATALOG) {
    await db.execute({
      sql: `
        INSERT INTO titles_catalog
          (track_type, min_points, title_name, perks_description, badge_motif)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (track_type, min_points) DO UPDATE SET
          perks_description = excluded.perks_description
      `,
      args: title
    });
  }

  for (const badge of BADGE_CATALOG) {
    await db.execute({
      sql: `
        INSERT OR IGNORE INTO badges (slug, name, description, icon_motif)
        VALUES (?, ?, ?, ?)
      `,
      args: badge
    });
  }
}

// Recalculate existing account standings without creating any accounts or activity.
async function recalculateAllUserStandings(db) {
  const usersResult = await db.execute({
    sql: 'SELECT id FROM users',
    args: []
  });
  for (const userRow of usersResult.rows) {
    const userId = Number(userRow.id);
    const papersResult = await db.execute({
      sql: `
        SELECT category,
               COUNT(*) AS contribution_count,
               SUM(CASE WHEN review_status = 'qualified' THEN 1 ELSE 0 END)
                 AS accredited_count
        FROM papers
        WHERE author_id = ?
        GROUP BY category
      `,
      args: [userId]
    });
    const makerPoints = calculateMakerPoints(papersResult.rows);

    const reviewsResult = await db.execute({
      sql: `
        SELECT COUNT(*) AS review_count
        FROM peer_reviews
        WHERE reviewer_id = ? AND is_helpful_verified = 1
      `,
      args: [userId]
    });
    const proofreaderPoints = Number(reviewsResult.rows[0].review_count) *
      PROOFREADER_POINTS_PER_REVIEW;
    const makerTitleResult = await db.execute({
      sql: `
        SELECT title_name
        FROM titles_catalog
        WHERE track_type = ? AND min_points <= ?
        ORDER BY min_points DESC
        LIMIT 1
      `,
      args: ['maker', makerPoints]
    });
    const proofreaderTitleResult = await db.execute({
      sql: `
        SELECT title_name
        FROM titles_catalog
        WHERE track_type = ? AND min_points <= ?
        ORDER BY min_points DESC
        LIMIT 1
      `,
      args: ['proofreader', proofreaderPoints]
    });

    await db.execute({
      sql: `
        UPDATE users
        SET maker_points = ?,
            proofreader_points = ?,
            current_maker_title = ?,
            current_proofreader_title = ?
        WHERE id = ?
      `,
      args: [
        makerPoints,
        proofreaderPoints,
        makerTitleResult.rows[0] ? makerTitleResult.rows[0].title_name : null,
        proofreaderTitleResult.rows[0] ? proofreaderTitleResult.rows[0].title_name : null,
        userId
      ]
    });
  }
}

// Add new user-profile columns to existing databases without rebuilding users.
async function ensureUserColumns(db) {
  const result = await db.execute({ sql: 'PRAGMA table_info(users)', args: [] });
  const columns = new Set(result.rows.map((column) => column.name));
  const additions = [
    ['is_admin', 'INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1))'],
    ['affiliations', "TEXT NOT NULL DEFAULT '[]'"],
    ['subject_interests', "TEXT NOT NULL DEFAULT '[]'"],
    ['email_verified_at', 'TEXT']
  ];
  for (const [name, definition] of additions) {
    if (!columns.has(name)) {
      await db.execute({
        sql: `ALTER TABLE users ADD COLUMN ${name} ${definition}`,
        args: []
      });
    }
  }
}

// Add reply-threading columns to existing comments tables without dropping data.
async function ensureCommentColumns(db) {
  const result = await db.execute({ sql: 'PRAGMA table_info(comments)', args: [] });
  const columns = new Set(result.rows.map((column) => column.name));

  if (!columns.has('parent_comment_id')) {
    await db.execute({
      sql: 'ALTER TABLE comments ADD COLUMN parent_comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE',
      args: []
    });
  }
}

// Convert a caller-supplied path into an isolated local libSQL client for tests.
function createLocalClient(databasePath) {
  if (databasePath === ':memory:') {
    return createClient({ url: 'file::memory:' });
  }

  const resolvedPath = path.resolve(databasePath);
  if (process.env.VERCEL === '1') {
    throw new Error('Local database files are not supported on Vercel; configure Turso instead.');
  }
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  return createClient({ url: `file:${resolvedPath}` });
}

// Return the selected database target without exposing the sample credential values.
function getDefaultDatabaseTarget() {
  const databaseUrl = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  const hasTursoCredentials = Boolean(
    databaseUrl &&
    authToken &&
    databaseUrl !== SAMPLE_TURSO_URL &&
    authToken !== SAMPLE_TURSO_TOKEN
  );
  return hasTursoCredentials ? databaseUrl : DEFAULT_DATABASE_PATH;
}

// Create schema and application catalogs atomically without inserting demo content.
async function initializeDatabase(databasePath) {
  const db = databasePath === undefined
    ? databaseClient
    : createLocalClient(databasePath);
  const ownsClient = db !== databaseClient;

  try {
    await db.execute({ sql: 'PRAGMA foreign_keys = ON', args: [] });
    const foreignKeysResult = await db.execute({ sql: 'PRAGMA foreign_keys', args: [] });
    if (!foreignKeysResult.rows[0] || Number(foreignKeysResult.rows[0].foreign_keys) !== 1) {
      throw new Error('SQLite foreign-key enforcement could not be enabled.');
    }

    const transaction = await db.transaction('write');
    try {
      for (const schemaSql of SCHEMA_STATEMENTS) {
        await transaction.execute({ sql: schemaSql, args: [] });
      }
      await ensureUserColumns(transaction);
      await ensureCommentColumns(transaction);
      await seedCatalogs(transaction);
      await recalculateAllUserStandings(transaction);

      const violations = await transaction.execute({
        sql: 'PRAGMA foreign_key_check',
        args: []
      });
      if (violations.rows.length > 0) {
        throw new Error('Archive initialization violates one or more database foreign keys.');
      }

      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  } finally {
    if (ownsClient) {
      await db.close();
    }
  }

  return databasePath || getDefaultDatabaseTarget();
}

// Report CLI failures and close the shared client so init-db exits cleanly.
async function runInitializer() {
  try {
    const databaseTarget = await initializeDatabase();
    console.log(`Initialized archive database at ${databaseTarget}`);
  } catch (error) {
    console.error('Database initialization failed:', error);
    process.exitCode = 1;
  } finally {
    await databaseClient.close();
  }
}

// Direct execution initializes the selected local or remote database.
if (require.main === module) {
  runInitializer();
}

// Export the async initializer for setup scripts and isolated database tests.
module.exports = {
  initializeDatabase
};

