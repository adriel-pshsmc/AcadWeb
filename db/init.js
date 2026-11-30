'use strict'; require('dotenv').config();

// Load local environment values before opening the SQLite database.
// Node's filesystem and path helpers ensure the database directory exists and
// keep the default database location independent of the process working directory.
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

// Import canonical track and category values so seed records stay in sync with
// the selectors and validation rules used by the rest of the application.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS,
  MATERIAL_CATEGORIES
} = require('../config/taxonomy');
// Keep seeded account standings consistent with the qualified records they receive.
const { recalculateUserStanding } = require('../utils/pointsEngine');

// Keep the default file beside this initializer; callers may pass another path
// (including :memory:) when running isolated setup checks.
const DEFAULT_DATABASE_PATH = path.join(__dirname, 'archive.db');

// Each statement creates one table; separate prepared statements keep schema
// setup explicit and avoid sending multi-statement SQL through a single prepare.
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
    org_tags TEXT,
    cv_bio TEXT,
    role TEXT NOT NULL DEFAULT 'scholar' CHECK (role IN ('scholar', 'panel_member')),
    maker_points INTEGER NOT NULL DEFAULT 0 CHECK (maker_points >= 0),
    proofreader_points INTEGER NOT NULL DEFAULT 0 CHECK (proofreader_points >= 0),
    current_maker_title TEXT,
    current_proofreader_title TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,

  // Papers retain track, category, status, files, anonymity, and revision history.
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

  // Peer reviews belong to a paper and a different user, enforced by the seed
  // workflow and application validation; one review per user/paper is allowed.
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
  // decision, and remarks that support a paper's qualification status.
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

  // A comment targets exactly one paper or one thread and may mark a solution.
  `CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    paper_id INTEGER REFERENCES papers(id) ON DELETE CASCADE,
    thread_id INTEGER REFERENCES threads(id) ON DELETE CASCADE,
    body_markdown TEXT NOT NULL,
    is_verified_solution INTEGER NOT NULL DEFAULT 0 CHECK (is_verified_solution IN (0, 1)),
    is_anonymous INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
    anon_alias TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((paper_id IS NOT NULL AND thread_id IS NULL) OR
           (paper_id IS NULL AND thread_id IS NOT NULL))
  )`,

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

// Prepare all seed reads and writes once; values from sample records are always
// passed as bindings rather than interpolated into SQL strings.
function prepareSeedStatements(db) {
  return {
    insertUser: db.prepare(`
      INSERT OR IGNORE INTO users
        (username, display_name, email, password_hash, batch_year, affiliation,
         org_tags, cv_bio, role, maker_points, proofreader_points)
      VALUES
        (@username, @displayName, @email, NULL, @batchYear, @affiliation,
         @orgTags, @bio, @role, 0, 0)
    `),
    getUserId: db.prepare('SELECT id FROM users WHERE username = ?'),
    insertTitle: db.prepare(`
      INSERT OR IGNORE INTO titles_catalog
        (track_type, min_points, title_name, perks_description, badge_motif)
      VALUES (?, ?, ?, ?, ?)
    `),
    insertBadge: db.prepare(`
      INSERT OR IGNORE INTO badges (slug, name, description, icon_motif)
      VALUES (?, ?, ?, ?)
    `),
    insertPaperIfMissing: db.prepare(`
      INSERT INTO papers
        (author_id, title, abstract, body_markdown, track, category, discipline,
         review_status, panel_notes, is_anonymous, anon_alias)
      SELECT @authorId, @title, @abstract, @body, @track, @category, @discipline,
             @status, @panelNotes, @isAnonymous, @anonAlias
      WHERE NOT EXISTS (
        SELECT 1 FROM papers
        WHERE author_id = @authorId AND title = @title AND track = @track
      )
    `),
    getPaperId: db.prepare(`
      SELECT id FROM papers
      WHERE author_id = ? AND title = ? AND track = ?
    `),
    insertPeerReviewIfMissing: db.prepare(`
      INSERT OR IGNORE INTO peer_reviews
        (paper_id, reviewer_id, verdict, rubric_accuracy, rubric_clarity,
         feedback_markdown, is_helpful_verified, is_anonymous, anon_alias)
      VALUES
        (@paperId, @reviewerId, @verdict, @accuracy, @clarity,
         @feedback, @helpful, @isAnonymous, @anonAlias)
    `),
    insertPanelEvaluationIfMissing: db.prepare(`
      INSERT OR IGNORE INTO panel_evaluations
        (paper_id, panelist_id, org_affiliation, score_rigor, score_clarity,
         score_originality, decision, remarks)
      VALUES
        (@paperId, @panelistId, @org, @rigor, @clarity, @originality,
         @decision, @remarks)
    `),
    insertThreadIfMissing: db.prepare(`
      INSERT INTO threads
        (author_id, title, body_markdown, discipline, is_solved,
         is_anonymous, anon_alias)
      SELECT @authorId, @title, @body, @discipline, @isSolved, @isAnonymous, @anonAlias
      WHERE NOT EXISTS (
        SELECT 1 FROM threads WHERE author_id = @authorId AND title = @title
      )
    `),
    getThreadId: db.prepare(`
      SELECT id FROM threads WHERE author_id = ? AND title = ?
    `),
    insertCommentIfMissing: db.prepare(`
      INSERT INTO comments
        (author_id, paper_id, thread_id, body_markdown, is_verified_solution,
         is_anonymous, anon_alias)
      SELECT @authorId, @paperId, @threadId, @body, @isVerified,
             @isAnonymous, @anonAlias
      WHERE NOT EXISTS (
        SELECT 1 FROM comments
        WHERE author_id = @authorId
          AND body_markdown = @body
          AND paper_id IS @paperId
          AND thread_id IS @threadId
      )
    `),
    insertUserBadge: db.prepare(`
      INSERT OR IGNORE INTO user_badges (user_id, badge_id)
      SELECT ?, id FROM badges WHERE slug = ?
    `)
  };
}

// Sample accounts are non-login demo records: NULL password_hash means seed
// data cannot be used as credentials, and registration can supply real hashes.
const SAMPLE_USERS = [
  {
    username: 'maya_sample',
    displayName: 'Maya Sample',
    email: 'maya@example.invalid',
    batchYear: 2027,
    affiliation: 'MTP',
    orgTags: 'MTP,DiscMath',
    bio: 'Sample academic reviewer author.',
    role: 'scholar'
  },
  {
    username: 'rafa_sample',
    displayName: 'Rafa Sample',
    email: 'rafa@example.invalid',
    batchYear: 2026,
    affiliation: 'TrOPhy',
    orgTags: 'TrOPhy',
    bio: 'Sample Olympiad reviewer author.',
    role: 'scholar'
  },
  {
    username: 'leo_sample',
    displayName: 'Leo Sample',
    email: 'leo@example.invalid',
    batchYear: 2028,
    affiliation: 'Jr. Team Bio',
    orgTags: 'Jr. Team Bio',
    bio: 'Sample reviewer with a revision requested.',
    role: 'scholar'
  },
  {
    username: 'nina_sample',
    displayName: 'Nina Sample',
    email: 'nina@example.invalid',
    batchYear: 2027,
    affiliation: 'WebDev',
    orgTags: 'WebDev',
    bio: 'Sample peer reviewer and forum participant.',
    role: 'scholar'
  },
  {
    username: 'panel_sample',
    displayName: 'Panel Sample',
    email: 'panel@example.invalid',
    batchYear: 2025,
    affiliation: 'MTP',
    orgTags: 'MTP,TrOPhy,DiscMath',
    bio: 'Sample committee member for local evaluation.',
    role: 'panel_member'
  }
];

// Thresholds and modest proofreader perks preserve the distinct progression
// rates defined by the project baseline.
const SAMPLE_TITLES = [
  ['maker', 10, 'Novice Scribe', 'Recognition for a first qualified deposit.', 'quill'],
  ['maker', 40, 'Archival Fellow', 'Priority showcase for qualified work.', 'laurel'],
  ['maker', 100, 'Laureate Compiler', 'Featured collection and maker distinction.', 'crown'],
  ['maker', 200, 'Grandmaster Polymath', 'Highest maker distinction and archive honors.', 'column'],
  ['proofreader', 20, 'Junior Errata Reader', 'A modest recognition for verified helpful reviews.', 'check'],
  ['proofreader', 60, 'Associate Copyeditor', 'A proofreader profile distinction.', 'scroll'],
  ['proofreader', 150, 'Senior Referee', 'Senior proofreader recognition.', 'seal']
];

// Badge rows are catalog samples only; awarding remains an application action.
const SAMPLE_BADGES = [
  ['first-deposit', 'First Deposit', 'A first qualified reviewer deposit.', 'quill'],
  ['helpful-proofreader', 'Helpful Proofreader', 'A verified helpful peer review.', 'check'],
  ['panel-member', 'Panel Member', 'A committee member profile marker.', 'laurel']
];

// These seed papers cover both tracks and all review lifecycle states. Taxonomy
// assertions below catch drift between the sample records and canonical config.
const SAMPLE_PAPERS = [
  {
    key: 'academic-qualified',
    author: 'maya_sample',
    title: 'Algebraic Inequalities: A Reviewer',
    abstract: 'A sample set of inequalities with annotated solution strategies.',
    body: '# Algebraic inequalities\n\nSample manuscript for repository browsing.',
    track: 'academic',
    category: 'self_written_material',
    discipline: 'Mathematics',
    status: 'qualified',
    panelNotes: 'Qualified after rubric and positive community consensus.',
    isAnonymous: 0,
    anonAlias: null
  },
  {
    key: 'academic-pending',
    author: 'rafa_sample',
    title: 'Integrated Science Practice Set',
    abstract: 'A sample cross-topic practice set awaiting committee review.',
    body: '# Integrated science\n\nSample practice questions.',
    track: 'academic',
    category: 'self_written_exam',
    discipline: 'Integrated Science',
    status: 'pending_panel',
    panelNotes: null,
    isAnonymous: 0,
    anonAlias: null
  },
  {
    key: 'academic-revision',
    author: 'leo_sample',
    title: 'Statistics Problem Solutions',
    abstract: 'A sample solution key with revision feedback.',
    body: '# Statistics\n\nSample solutions pending revision.',
    track: 'academic',
    category: 'solution_key',
    discipline: 'Statistics & Probability',
    status: 'needs_revision',
    panelNotes: 'Clarify the reasoning for the final probability result.',
    isAnonymous: 1,
    anonAlias: 'Anonymous Scholar #0042'
  },
  {
    key: 'olympiad-qualified',
    author: 'rafa_sample',
    title: 'IMO Number Theory Notes',
    abstract: 'A sample set of Olympiad number theory notes.',
    body: '# Number theory\n\nSample IMO preparation material.',
    track: 'olympiad',
    category: 'self_written_material',
    discipline: 'IMO',
    status: 'qualified',
    panelNotes: 'Qualified after rubric and positive community consensus.',
    isAnonymous: 0,
    anonAlias: null
  },
  {
    key: 'olympiad-pending',
    author: 'maya_sample',
    title: 'TrOPhy Mechanics Review',
    abstract: 'A sample mechanics reviewer awaiting committee review.',
    body: '# Mechanics\n\nSample physics reviewer.',
    track: 'olympiad',
    category: 'self_written_exam',
    discipline: 'IPhO',
    status: 'pending_panel',
    panelNotes: null,
    isAnonymous: 0,
    anonAlias: null
  },
  {
    key: 'olympiad-revision',
    author: 'leo_sample',
    title: 'IChO Stoichiometry Solutions',
    abstract: 'A sample chemistry solution key with requested corrections.',
    body: '# Stoichiometry\n\nSample chemistry solutions pending revision.',
    track: 'olympiad',
    category: 'solution_key',
    discipline: 'IChO',
    status: 'needs_revision',
    panelNotes: 'Show the unit conversions used in each final answer.',
    isAnonymous: 0,
    anonAlias: null
  }
];

// Peer-review seeds make qualified, pending, and revision-requested states
// inspectable; the seed values obey the no-self-review rule.
const SAMPLE_PEER_REVIEWS = [
  ['academic-qualified', 'rafa_sample', 'positive', 5, 4, 'Clear solutions and useful explanations.', 1, 0, null],
  ['academic-qualified', 'nina_sample', 'positive', 4, 5, 'Well organized and easy to follow.', 1, 1, 'Anonymous Scholar #0137'],
  ['academic-pending', 'nina_sample', 'positive', 4, 4, 'Useful questions; awaiting panel review.', 0, 0, null],
  ['academic-revision', 'maya_sample', 'needs_revision', 2, 3, 'Please justify the final probability step.', 0, 0, null],
  ['academic-revision', 'rafa_sample', 'needs_revision', 2, 2, 'Several intermediate calculations need explanation.', 0, 1, 'Anonymous Scholar #0611'],
  ['olympiad-qualified', 'maya_sample', 'positive', 5, 5, 'Rigorous and clearly presented preparation notes.', 1, 0, null],
  ['olympiad-qualified', 'nina_sample', 'positive', 4, 4, 'Strong examples and complete reasoning.', 1, 0, null],
  ['olympiad-pending', 'rafa_sample', 'positive', 4, 4, 'Helpful mechanics review; panel review remains pending.', 0, 0, null],
  ['olympiad-revision', 'maya_sample', 'needs_revision', 2, 3, 'Include balanced equations with the calculations.', 0, 0, null],
  ['olympiad-revision', 'rafa_sample', 'needs_revision', 3, 2, 'Explain the stoichiometric ratios in the answer key.', 0, 0, null]
];

// Seed peer-review comments, rubric scores, and panel decisions for qualified
// examples; both panel decisions meet the four-point rubric threshold.
const SAMPLE_PANEL_EVALUATIONS = [
  ['academic-qualified', 'MTP', 5, 4, 5, 'qualified', 'Rubric average exceeds 4.0; community reviews are net positive.'],
  ['olympiad-qualified', 'MTP', 4, 5, 5, 'qualified', 'Rubric average exceeds 4.0; community reviews are net positive.']
];

// Standalone forum examples cover distinct disciplines and both solved states.
const SAMPLE_THREADS = [
  {
    author: 'maya_sample',
    title: 'How can I prove this inequality?',
    body: 'Find a proof for the inequality and explain when equality holds.',
    discipline: 'Mathematics',
    isSolved: 1,
    isAnonymous: 0,
    anonAlias: null
  },
  {
    author: 'nina_sample',
    title: 'A mechanics question about inclined planes',
    body: 'How should friction be incorporated into this force balance?',
    discipline: 'Physics',
    isSolved: 0,
    isAnonymous: 1,
    anonAlias: 'Anonymous Scholar #0284'
  },
  {
    author: 'rafa_sample',
    title: 'Choosing a graph algorithm for this problem',
    body: 'Would breadth-first search or Dijkstra be appropriate here?',
    discipline: 'Computer Science',
    isSolved: 0,
    isAnonymous: 0,
    anonAlias: null
  }
];

// Comments attach to exactly one paper or thread; the first thread comment is
// marked as a verified solution because its parent thread is seeded as solved.
const SAMPLE_COMMENTS = [
  {
    author: 'nina_sample',
    paperTitle: 'Algebraic Inequalities: A Reviewer',
    paperAuthor: 'maya_sample',
    body: 'The equality case is especially clear in the final section.',
    isVerified: 0,
    isAnonymous: 0,
    anonAlias: null
  },
  {
    author: 'rafa_sample',
    threadTitle: 'How can I prove this inequality?',
    threadAuthor: 'maya_sample',
    body: 'Try applying AM-GM to the paired terms, then check equality conditions.',
    isVerified: 1,
    isAnonymous: 0,
    anonAlias: null
  },
  {
    author: 'maya_sample',
    threadTitle: 'A mechanics question about inclined planes',
    threadAuthor: 'nina_sample',
    body: 'Resolve gravity parallel and perpendicular to the plane before adding friction.',
    isVerified: 0,
    isAnonymous: 0,
    anonAlias: null
  }
];

// Insert a sample badge award only when both the user and badge exist.
const SAMPLE_USER_BADGES = [
  ['maya_sample', 'first-deposit'],
  ['nina_sample', 'helpful-proofreader'],
  ['panel_sample', 'panel-member']
];

// Resolve a seeded account by its unique username so foreign keys use database
// IDs rather than assuming any particular insertion order.
function requireUserId(statements, username) {
  const row = statements.getUserId.get(username);
  if (!row) {
    throw new Error(`Seed user was not found: ${username}`);
  }
  return row.id;
}

// Convert a seed paper's stable key to its row ID for reviews and evaluations.
function requirePaperId(statements, paperIds, paperKey) {
  const paperId = paperIds.get(paperKey);
  if (!paperId) {
    throw new Error(`Seed paper was not found: ${paperKey}`);
  }
  return paperId;
}

// Validate the finite seed list against canonical taxonomy and category keys
// before any sample data is written.
function validateSeedTaxonomy() {
  const olympiadCodes = new Set(INTERNATIONAL_OLYMPIADS.map((event) => event.code));
  const academicSubjects = new Set(ACADEMIC_SUBJECTS);
  const materialCategories = new Set(Object.keys(MATERIAL_CATEGORIES));

  for (const paper of SAMPLE_PAPERS) {
    const disciplineIsValid = paper.track === 'academic'
      ? academicSubjects.has(paper.discipline)
      : olympiadCodes.has(paper.discipline);

    if (!disciplineIsValid) {
      throw new Error(`Invalid seeded discipline for ${paper.title}: ${paper.discipline}`);
    }

    if (!materialCategories.has(paper.category)) {
      throw new Error(`Invalid seeded material category for ${paper.title}: ${paper.category}`);
    }
  }
}

// Apply idempotent sample inserts in dependency order inside the caller's
// transaction so foreign-key references always point to existing rows.
function seedDatabase(db) {
  const statements = prepareSeedStatements(db);
  const paperIds = new Map();
  const threadIds = new Map();

  for (const user of SAMPLE_USERS) {
    statements.insertUser.run(user);
  }

  for (const title of SAMPLE_TITLES) {
    statements.insertTitle.run(...title);
  }

  for (const badge of SAMPLE_BADGES) {
    statements.insertBadge.run(...badge);
  }

  for (const paper of SAMPLE_PAPERS) {
    const authorId = requireUserId(statements, paper.author);
    statements.insertPaperIfMissing.run({
      authorId,
      title: paper.title,
      abstract: paper.abstract,
      body: paper.body,
      track: paper.track,
      category: paper.category,
      discipline: paper.discipline,
      status: paper.status,
      panelNotes: paper.panelNotes,
      isAnonymous: paper.isAnonymous,
      anonAlias: paper.anonAlias
    });

    const row = statements.getPaperId.get(authorId, paper.title, paper.track);
    if (!row) {
      throw new Error(`Seed paper insert failed: ${paper.title}`);
    }
    paperIds.set(paper.key, row.id);
  }

  for (const review of SAMPLE_PEER_REVIEWS) {
    const [paperKey, reviewerUsername, verdict, accuracy, clarity,
      feedback, helpful, isAnonymous, anonAlias] = review;
    statements.insertPeerReviewIfMissing.run({
      paperId: requirePaperId(statements, paperIds, paperKey),
      reviewerId: requireUserId(statements, reviewerUsername),
      verdict,
      accuracy,
      clarity,
      feedback,
      helpful,
      isAnonymous,
      anonAlias
    });
  }

  for (const evaluation of SAMPLE_PANEL_EVALUATIONS) {
    const [paperKey, org, rigor, clarity, originality, decision, remarks] = evaluation;
    statements.insertPanelEvaluationIfMissing.run({
      paperId: requirePaperId(statements, paperIds, paperKey),
      panelistId: requireUserId(statements, 'panel_sample'),
      org,
      rigor,
      clarity,
      originality,
      decision,
      remarks
    });
  }

  for (const thread of SAMPLE_THREADS) {
    const authorId = requireUserId(statements, thread.author);
    statements.insertThreadIfMissing.run({
      authorId,
      title: thread.title,
      body: thread.body,
      discipline: thread.discipline,
      isSolved: thread.isSolved,
      isAnonymous: thread.isAnonymous,
      anonAlias: thread.anonAlias
    });

    const row = statements.getThreadId.get(authorId, thread.title);
    if (!row) {
      throw new Error(`Seed thread insert failed: ${thread.title}`);
    }
    threadIds.set(`${thread.author}:${thread.title}`, row.id);
  }

  for (const comment of SAMPLE_COMMENTS) {
    const isPaperComment = Boolean(comment.paperTitle);
    const targetAuthor = isPaperComment ? comment.paperAuthor : comment.threadAuthor;
    const targetTitle = isPaperComment ? comment.paperTitle : comment.threadTitle;
    const paperId = isPaperComment
      ? statements.getPaperId.get(
        requireUserId(statements, targetAuthor),
        targetTitle,
        SAMPLE_PAPERS.find((paper) => paper.title === targetTitle).track
      ).id
      : null;
    const threadId = isPaperComment
      ? null
      : threadIds.get(`${targetAuthor}:${targetTitle}`);

    statements.insertCommentIfMissing.run({
      authorId: requireUserId(statements, comment.author),
      paperId,
      threadId,
      body: comment.body,
      isVerified: comment.isVerified,
      isAnonymous: comment.isAnonymous,
      anonAlias: comment.anonAlias
    });
  }

  for (const [username, badgeSlug] of SAMPLE_USER_BADGES) {
    statements.insertUserBadge.run(requireUserId(statements, username), badgeSlug);
  }
}

// Create the schema and sample content atomically, with SQLite foreign-key
// enforcement enabled before the transaction begins.
function initializeDatabase(databasePath = DEFAULT_DATABASE_PATH) {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  validateSeedTaxonomy();

  const db = new Database(databasePath);
  try {
    db.pragma('foreign_keys = ON');
    db.pragma('journal_mode = WAL');

    const initialize = db.transaction(() => {
      for (const schemaSql of SCHEMA_STATEMENTS) {
        db.prepare(schemaSql).run();
      }
      seedDatabase(db);
    });

    initialize();

    // Recompute seeded ladders only after their papers, reviews, and titles exist.
    const getSeedUserId = db.prepare('SELECT id FROM users WHERE username = ?');
    for (const user of SAMPLE_USERS) {
      const row = getSeedUserId.get(user.username);
      if (!row) {
        throw new Error(`Seed user was not found after initialization: ${user.username}`);
      }
      recalculateUserStanding(db, row.id);
    }
  } finally {
    db.close();
  }

  return databasePath;
}

// Running this file directly creates db/archive.db; requiring it exposes the
// initializer without performing filesystem or database work as a side effect.
if (require.main === module) {
  const databasePath = initializeDatabase();
  console.log(`Initialized archive database at ${databasePath}`);
}

// Export a single explicit entry point so tests and setup scripts can choose
// their own database path without duplicating initialization logic.
module.exports = {
  initializeDatabase
};
