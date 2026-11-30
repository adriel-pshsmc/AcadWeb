'use strict'; require('dotenv').config();

// Load local environment values before opening a local or remote database client.
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@libsql/client');
const databaseClient = require('./client');

// Import canonical track and category values so seed records stay in sync with
// the selectors and validation rules used by the rest of the application.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS,
  MATERIAL_CATEGORIES
} = require('../config/taxonomy');
// Keep the fallback path beside this initializer and support isolated test files.
const DEFAULT_DATABASE_PATH = path.join(__dirname, 'archive.db');
const SAMPLE_TURSO_URL = 'libsql://your-db-name.turso.io';
const SAMPLE_TURSO_TOKEN = 'your_turso_auth_token_here';
const PROOFREADER_POINTS_PER_REVIEW = 2;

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

// Keep seed SQL parameterized; every operation passes its values through args.
function createSeedStatements(db) {
  const execute = (sql, args = []) => db.execute({ sql, args });

  return {
    insertUser(user) {
      return execute(`
      INSERT OR IGNORE INTO users
        (username, display_name, email, password_hash, batch_year, affiliation,
         org_tags, cv_bio, role, maker_points, proofreader_points)
      VALUES
        (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, 0)
    `, [
        user.username,
        user.displayName,
        user.email,
        user.batchYear,
        user.affiliation,
        user.orgTags,
        user.bio,
        user.role
      ]);
    },
    getUserId(username) {
      return execute('SELECT id FROM users WHERE username = ?', [username]);
    },
    insertTitle(title) {
      return execute(`
      INSERT OR IGNORE INTO titles_catalog
        (track_type, min_points, title_name, perks_description, badge_motif)
      VALUES (?, ?, ?, ?, ?)
    `, title);
    },
    insertBadge(badge) {
      return execute(`
      INSERT OR IGNORE INTO badges (slug, name, description, icon_motif)
      VALUES (?, ?, ?, ?)
    `, badge);
    },
    insertPaperIfMissing(paper) {
      return execute(`
      INSERT INTO papers
        (author_id, title, abstract, body_markdown, track, category, discipline,
         review_status, panel_notes, is_anonymous, anon_alias)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM papers
        WHERE author_id = ? AND title = ? AND track = ?
      )
    `, [
        paper.authorId,
        paper.title,
        paper.abstract,
        paper.body,
        paper.track,
        paper.category,
        paper.discipline,
        paper.status,
        paper.panelNotes,
        paper.isAnonymous,
        paper.anonAlias,
        paper.authorId,
        paper.title,
        paper.track
      ]);
    },
    getPaperId(authorId, title, track) {
      return execute(`
      SELECT id FROM papers
      WHERE author_id = ? AND title = ? AND track = ?
    `, [authorId, title, track]);
    },
    insertPeerReviewIfMissing(review) {
      return execute(`
      INSERT OR IGNORE INTO peer_reviews
        (paper_id, reviewer_id, verdict, rubric_accuracy, rubric_clarity,
         feedback_markdown, is_helpful_verified, is_anonymous, anon_alias)
      VALUES
        (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        review.paperId,
        review.reviewerId,
        review.verdict,
        review.accuracy,
        review.clarity,
        review.feedback,
        review.helpful,
        review.isAnonymous,
        review.anonAlias
      ]);
    },
    insertPanelEvaluationIfMissing(evaluation) {
      return execute(`
      INSERT OR IGNORE INTO panel_evaluations
        (paper_id, panelist_id, org_affiliation, score_rigor, score_clarity,
         score_originality, decision, remarks)
      VALUES
        (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        evaluation.paperId,
        evaluation.panelistId,
        evaluation.org,
        evaluation.rigor,
        evaluation.clarity,
        evaluation.originality,
        evaluation.decision,
        evaluation.remarks
      ]);
    },
    insertThreadIfMissing(thread) {
      return execute(`
      INSERT INTO threads
        (author_id, title, body_markdown, discipline, is_solved,
         is_anonymous, anon_alias)
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM threads WHERE author_id = ? AND title = ?
      )
    `, [
        thread.authorId,
        thread.title,
        thread.body,
        thread.discipline,
        thread.isSolved,
        thread.isAnonymous,
        thread.anonAlias,
        thread.authorId,
        thread.title
      ]);
    },
    getThreadId(authorId, title) {
      return execute(`
      SELECT id FROM threads WHERE author_id = ? AND title = ?
    `, [authorId, title]);
    },
    insertCommentIfMissing(comment) {
      return execute(`
      INSERT INTO comments
        (author_id, paper_id, thread_id, body_markdown, is_verified_solution,
         is_anonymous, anon_alias)
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM comments
        WHERE author_id = ?
          AND body_markdown = ?
          AND paper_id IS ?
          AND thread_id IS ?
      )
    `, [
        comment.authorId,
        comment.paperId,
        comment.threadId,
        comment.body,
        comment.isVerified,
        comment.isAnonymous,
        comment.anonAlias,
        comment.authorId,
        comment.body,
        comment.paperId,
        comment.threadId
      ]);
    },
    insertUserBadge(userId, badgeSlug) {
      return execute(`
      INSERT OR IGNORE INTO user_badges (user_id, badge_id)
      SELECT ?, id FROM badges WHERE slug = ?
    `, [userId, badgeSlug]);
    }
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

// Resolve a seeded account asynchronously so foreign keys use actual row IDs.
async function requireUserId(statements, username) {
  const result = await statements.getUserId(username);
  const row = result.rows[0];
  if (!row) {
    throw new Error(`Seed user was not found: ${username}`);
  }
  return Number(row.id);
}

// Convert a seed paper's stable key to its row ID for reviews and evaluations.
function requirePaperId(paperIds, paperKey) {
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

// Apply idempotent sample inserts in dependency order within one async transaction.
async function seedDatabase(db) {
  const statements = createSeedStatements(db);
  const paperIds = new Map();
  const threadIds = new Map();

  for (const user of SAMPLE_USERS) {
    await statements.insertUser(user);
  }

  for (const title of SAMPLE_TITLES) {
    await statements.insertTitle(title);
  }

  for (const badge of SAMPLE_BADGES) {
    await statements.insertBadge(badge);
  }

  for (const paper of SAMPLE_PAPERS) {
    const authorId = await requireUserId(statements, paper.author);
    await statements.insertPaperIfMissing({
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

    const result = await statements.getPaperId(authorId, paper.title, paper.track);
    const row = result.rows[0];
    if (!row) {
      throw new Error(`Seed paper insert failed: ${paper.title}`);
    }
    paperIds.set(paper.key, Number(row.id));
  }

  for (const review of SAMPLE_PEER_REVIEWS) {
    const [paperKey, reviewerUsername, verdict, accuracy, clarity,
      feedback, helpful, isAnonymous, anonAlias] = review;
    await statements.insertPeerReviewIfMissing({
      paperId: requirePaperId(paperIds, paperKey),
      reviewerId: await requireUserId(statements, reviewerUsername),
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
    await statements.insertPanelEvaluationIfMissing({
      paperId: requirePaperId(paperIds, paperKey),
      panelistId: await requireUserId(statements, 'panel_sample'),
      org,
      rigor,
      clarity,
      originality,
      decision,
      remarks
    });
  }

  for (const thread of SAMPLE_THREADS) {
    const authorId = await requireUserId(statements, thread.author);
    await statements.insertThreadIfMissing({
      authorId,
      title: thread.title,
      body: thread.body,
      discipline: thread.discipline,
      isSolved: thread.isSolved,
      isAnonymous: thread.isAnonymous,
      anonAlias: thread.anonAlias
    });

    const result = await statements.getThreadId(authorId, thread.title);
    const row = result.rows[0];
    if (!row) {
      throw new Error(`Seed thread insert failed: ${thread.title}`);
    }
    threadIds.set(`${thread.author}:${thread.title}`, Number(row.id));
  }

  for (const comment of SAMPLE_COMMENTS) {
    const isPaperComment = Boolean(comment.paperTitle);
    const targetAuthor = isPaperComment ? comment.paperAuthor : comment.threadAuthor;
    const targetTitle = isPaperComment ? comment.paperTitle : comment.threadTitle;
    const paper = isPaperComment
      ? SAMPLE_PAPERS.find((samplePaper) => samplePaper.title === targetTitle)
      : null;
    if (isPaperComment && !paper) {
      throw new Error(`Seed comment references unknown paper: ${targetTitle}`);
    }

    const paperId = paper ? requirePaperId(paperIds, paper.key) : null;
    const threadId = isPaperComment
      ? null
      : threadIds.get(`${targetAuthor}:${targetTitle}`) || null;
    if (!isPaperComment && !threadId) {
      throw new Error(`Seed comment references unknown thread: ${targetTitle}`);
    }

    await statements.insertCommentIfMissing({
      authorId: await requireUserId(statements, comment.author),
      paperId,
      threadId,
      body: comment.body,
      isVerified: comment.isVerified,
      isAnonymous: comment.isAnonymous,
      anonAlias: comment.anonAlias
    });
  }

  for (const [username, badgeSlug] of SAMPLE_USER_BADGES) {
    await statements.insertUserBadge(await requireUserId(statements, username), badgeSlug);
  }
}

// Recalculate seed users' separate maker/proofreader totals from qualified source rows.
async function recalculateSeedStandings(db) {
  for (const user of SAMPLE_USERS) {
    const userResult = await db.execute({
      sql: 'SELECT id FROM users WHERE username = ?',
      args: [user.username]
    });
    const userRow = userResult.rows[0];
    if (!userRow) {
      throw new Error(`Seed user was not found after initialization: ${user.username}`);
    }
    const userId = Number(userRow.id);

    const papersResult = await db.execute({
      sql: `
        SELECT category, COUNT(*) AS contribution_count
        FROM papers
        WHERE author_id = ? AND review_status = 'qualified'
        GROUP BY category
      `,
      args: [userId]
    });
    let makerPoints = 0;
    for (const contribution of papersResult.rows) {
      const category = String(contribution.category);
      if (!Object.prototype.hasOwnProperty.call(MATERIAL_CATEGORIES, category)) {
        throw new Error(`Unknown qualified paper category: ${category}`);
      }
      makerPoints += MATERIAL_CATEGORIES[category].points *
        Number(contribution.contribution_count);
    }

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

// Create schema and seed rows atomically using async libSQL transaction calls.
async function initializeDatabase(databasePath) {
  validateSeedTaxonomy();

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
      await seedDatabase(transaction);
      await recalculateSeedStandings(transaction);

      const violations = await transaction.execute({
        sql: 'PRAGMA foreign_key_check',
        args: []
      });
      if (violations.rows.length > 0) {
        throw new Error('Seed data violates one or more database foreign keys.');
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
