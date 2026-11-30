'use strict';

// Use the canonical taxonomies to filter papers and classify standalone threads.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS,
  MATERIAL_CATEGORIES
} = require('../config/taxonomy');
const statementsByDatabase = new WeakMap();
const HOME_FILTERS = Object.freeze([
  { value: 'all', label: 'All' },
  { value: 'academic', label: 'Academic Track (G7–10)' },
  { value: 'olympiad', label: 'Olympiad Track' },
  { value: 'needs-review', label: 'Needs Peer Review' }
]);
const academicDisciplineBindings = Object.fromEntries(
  ACADEMIC_SUBJECTS.map((subject, index) => [`academicSubject${index}`, subject])
);
const academicDisciplinePlaceholders = ACADEMIC_SUBJECTS
  .map((subject, index) => `@academicSubject${index}`)
  .join(', ');

// Prepare fixed paper/thread search statements once for each SQLite connection.
function prepareStatements(db) {
  return {
    searchPapers: db.prepare(`
      SELECT paper.id, paper.title, paper.abstract, paper.track, paper.category,
             paper.discipline, paper.thumbnail_path, paper.review_status,
             paper.is_anonymous, paper.anon_alias, paper.created_at,
             CASE WHEN paper.is_anonymous = 1
               THEN COALESCE(paper.anon_alias, 'Anonymous Scholar')
               ELSE author.display_name
             END AS public_author_name
      FROM papers paper
      JOIN users author ON author.id = paper.author_id
      WHERE (@filterTrack IS NULL OR paper.track = @filterTrack)
        AND (@discipline IS NULL OR paper.discipline = @discipline)
        AND (@needsReview = 0 OR paper.review_status = 'pending_panel')
        AND (
          @query = ''
          OR paper.title LIKE @pattern ESCAPE '\\'
          OR paper.abstract LIKE @pattern ESCAPE '\\'
          OR paper.discipline LIKE @pattern ESCAPE '\\'
        )
      ORDER BY paper.created_at DESC, paper.id DESC
      LIMIT 40
    `),
    searchActiveThreads: db.prepare(`
      SELECT thread.id, thread.title, thread.body_markdown, thread.discipline,
             thread.is_solved, thread.is_anonymous, thread.anon_alias, thread.created_at,
             CASE WHEN thread.is_anonymous = 1
               THEN COALESCE(thread.anon_alias, 'Anonymous Scholar')
               ELSE author.display_name
             END AS public_author_name,
             CASE WHEN thread.is_anonymous = 1 THEN NULL ELSE author.username END
               AS public_author_username,
             (SELECT COUNT(*) FROM comments comment WHERE comment.thread_id = thread.id)
               AS comment_count,
             CASE WHEN thread.discipline IN (${academicDisciplinePlaceholders})
               THEN 'academic' ELSE 'olympiad'
             END AS track
      FROM threads thread
      JOIN users author ON author.id = thread.author_id
      WHERE thread.is_solved = 0
        AND (
          @filterTrack IS NULL
          OR (CASE WHEN thread.discipline IN (${academicDisciplinePlaceholders})
              THEN 'academic' ELSE 'olympiad' END) = @filterTrack
        )
        AND (@discipline IS NULL OR thread.discipline = @discipline)
        AND (
          @query = ''
          OR thread.title LIKE @pattern ESCAPE '\\'
          OR thread.body_markdown LIKE @pattern ESCAPE '\\'
          OR thread.discipline LIKE @pattern ESCAPE '\\'
        )
      ORDER BY thread.created_at DESC, thread.id DESC
      LIMIT 40
    `)
  };
}

// Reuse prepared queries only with the database connection that created them.
function getStatements(db) {
  if (!statementsByDatabase.has(db)) {
    statementsByDatabase.set(db, prepareStatements(db));
  }
  return statementsByDatabase.get(db);
}

// Escape LIKE metacharacters so search input remains a literal phrase.
function escapeLikeTerm(term) {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

// Validate the homepage's filter, search text, and optional taxonomy discipline.
function readHomeFilters(req, res) {
  const query = req.query || {};
  const rawFilter = query.filter === undefined ? 'all' : query.filter;
  const rawTerm = query.q === undefined ? '' : query.q;
  const rawDiscipline = query.discipline === undefined ? '' : query.discipline;

  if (typeof rawFilter !== 'string' ||
      !HOME_FILTERS.some((filter) => filter.value === rawFilter)) {
    res.status(400).type('text').send('Choose a supported homepage filter.');
    return null;
  } else if (typeof rawTerm !== 'string' || rawTerm.trim().length > 200) {
    res.status(400).type('text').send('Search text must be 200 characters or fewer.');
    return null;
  } else if (typeof rawDiscipline !== 'string') {
    res.status(400).type('text').send('Choose one discipline filter.');
    return null;
  }

  const term = rawTerm.trim();
  const discipline = rawDiscipline.trim();
  const knownDiscipline = discipline === '' ||
    ACADEMIC_SUBJECTS.includes(discipline) ||
    INTERNATIONAL_OLYMPIADS.some((event) => event.code === discipline);
  if (!knownDiscipline) {
    res.status(400).type('text').send('Choose a canonical academic subject or Olympiad.');
    return null;
  }

  return {
    filter: rawFilter,
    term,
    discipline: discipline || null,
    track: rawFilter === 'academic' || rawFilter === 'olympiad' ? rawFilter : null,
    needsReview: rawFilter === 'needs-review' ? 1 : 0
  };
}

// Render one newest-first stream of eligible papers and active problem threads.
function showHome(req, res) {
  const filters = readHomeFilters(req, res);
  if (!filters) {
    return;
  }

  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.prepare !== 'function') {
    console.error('Homepage route has no configured SQLite database connection.');
    return res.status(500).type('text').send('The archive homepage is temporarily unavailable.');
  }

  const bindings = {
    filterTrack: filters.track,
    discipline: filters.discipline,
    needsReview: filters.needsReview,
    query: filters.term,
    pattern: `%${escapeLikeTerm(filters.term)}%`,
    ...academicDisciplineBindings
  };

  try {
    const statements = getStatements(db);
    const papers = statements.searchPapers.all(bindings);
    const threads = filters.filter === 'needs-review'
      ? []
      : statements.searchActiveThreads.all(bindings);

    const paperCards = papers.map((paper) => {
      const makerPoints = MATERIAL_CATEGORIES[paper.category].points;
      return {
        ...paper,
        kind: 'paper',
        categoryLabel: MATERIAL_CATEGORIES[paper.category].label,
        makerPoints,
        pointLabel: paper.review_status === 'qualified'
          ? `${makerPoints} maker points awarded`
          : `${makerPoints} potential maker points after qualification`
      };
    });
    const threadCards = threads.map((thread) => ({ ...thread, kind: 'thread' }));
    const feed = paperCards.concat(threadCards)
      .sort((left, right) => {
        const byDate = String(right.created_at).localeCompare(String(left.created_at));
        if (byDate !== 0) {
          return byDate;
        }
        return left.kind.localeCompare(right.kind) || right.id - left.id;
      })
      .slice(0, 50);

    return res.render('index', {
      homeFilters: HOME_FILTERS,
      search: filters,
      feed
    });
  } catch (error) {
    console.error('Archive homepage search failed.', error);
    return res.status(500).type('text').send('The archive search could not be completed.');
  }
}

// Export the homepage handler for app.js and isolated route integration tests.
module.exports = {
  showHome
};
