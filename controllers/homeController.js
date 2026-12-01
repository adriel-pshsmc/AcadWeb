'use strict';

// Use the canonical taxonomies to filter papers and classify standalone threads.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS,
  MATERIAL_CATEGORIES
} = require('../config/taxonomy');
const { sanitizePublicAuthor } = require('../utils/anonymizer');
const HOME_FILTERS = Object.freeze([
  { value: 'all', label: 'All' },
  { value: 'academic', label: 'Academic Track (G7–10)' },
  { value: 'olympiad', label: 'Olympiad Track' },
  { value: 'unaccredited', label: 'Unaccredited' }
]);
const academicDisciplinePlaceholders = ACADEMIC_SUBJECTS.map(() => '?').join(', ');

// Escape LIKE metacharacters so search input remains a literal phrase.
function escapeLikeTerm(term) {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

// Validate the homepage's filter, search text, and optional taxonomy discipline.
function readHomeFilters(req, res) {
  const query = req.query || {};
  const requestedFilter = query.filter === undefined ? 'all' : query.filter;
  const rawFilter = requestedFilter === 'needs-review' ? 'unaccredited' : requestedFilter;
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
    unaccreditedOnly: rawFilter === 'unaccredited' ? 1 : 0
  };
}

// Render one newest-first stream of eligible papers and active problem threads.
async function showHome(req, res, next) {
  const filters = readHomeFilters(req, res);
  if (!filters) {
    return;
  }

  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.execute !== 'function') {
    return next(new Error('Homepage route has no configured libSQL database connection.'));
  }

  const pattern = `%${escapeLikeTerm(filters.term)}%`;
  const paperSql = `
    SELECT paper.id, paper.title, paper.abstract, paper.track, paper.category,
           paper.discipline, paper.file_path, paper.file_type,
           paper.thumbnail_path, paper.review_status,
           paper.is_anonymous, paper.anon_alias, paper.created_at,
           CASE WHEN paper.is_anonymous = 1
             THEN COALESCE(paper.anon_alias, 'Anonymous Scholar')
             ELSE author.display_name
           END AS public_author_name,
           CASE WHEN paper.is_anonymous = 1 THEN NULL ELSE author.username
             END AS public_author_username
    FROM papers paper
    JOIN users author ON author.id = paper.author_id
    WHERE (? IS NULL OR paper.track = ?)
      AND (? IS NULL OR paper.discipline = ?)
      AND (? = 0 OR paper.review_status != 'qualified')
      AND (
        ? = ''
        OR paper.title LIKE ? ESCAPE '\\'
        OR paper.abstract LIKE ? ESCAPE '\\'
        OR paper.discipline LIKE ? ESCAPE '\\'
      )
    ORDER BY paper.created_at DESC, paper.id DESC
    LIMIT 40
  `;
  const paperArgs = [
    filters.track, filters.track,
    filters.discipline, filters.discipline,
    filters.unaccreditedOnly,
    filters.term, pattern, pattern, pattern
  ];
  const threadSql = `
    SELECT thread.id, thread.title, thread.body_markdown, thread.discipline,
           thread.is_solved, thread.is_anonymous, thread.anon_alias, thread.created_at,
           CASE WHEN thread.is_anonymous = 1
             THEN COALESCE(thread.anon_alias, 'Anonymous Scholar')
             ELSE author.display_name
           END AS public_author_name,
           CASE WHEN thread.is_anonymous = 1 THEN NULL ELSE author.username
             END AS public_author_username,
           (SELECT COUNT(*) FROM comments comment WHERE comment.thread_id = thread.id)
             AS comment_count,
           CASE WHEN thread.discipline IN (${academicDisciplinePlaceholders})
             THEN 'academic' ELSE 'olympiad'
           END AS track
    FROM threads thread
    JOIN users author ON author.id = thread.author_id
    WHERE thread.is_solved = 0
      AND (? IS NULL OR
        (CASE WHEN thread.discipline IN (${academicDisciplinePlaceholders})
          THEN 'academic' ELSE 'olympiad' END) = ?)
      AND (? IS NULL OR thread.discipline = ?)
      AND (
        ? = ''
        OR thread.title LIKE ? ESCAPE '\\'
        OR thread.body_markdown LIKE ? ESCAPE '\\'
        OR thread.discipline LIKE ? ESCAPE '\\'
      )
    ORDER BY thread.created_at DESC, thread.id DESC
    LIMIT 40
  `;
  const threadArgs = [
    ...ACADEMIC_SUBJECTS,
    filters.track, ...ACADEMIC_SUBJECTS, filters.track,
    filters.discipline, filters.discipline,
    filters.term, pattern, pattern, pattern
  ];

  try {
    const paperResult = await db.execute({ sql: paperSql, args: paperArgs });
    const threadResult = filters.filter === 'unaccredited'
      ? { rows: [] }
      : await db.execute({ sql: threadSql, args: threadArgs });
    const paperCards = paperResult.rows.map((paper) => {
      const category = MATERIAL_CATEGORIES[paper.category];
      const accreditationPoints = category.points - category.publicationPoints;
      return {
        ...sanitizePublicAuthor(paper),
        kind: 'paper',
        categoryLabel: category.label,
        makerPoints: category.points,
        publicationPoints: category.publicationPoints,
        accreditationPoints,
        pointLabel: paper.review_status === 'qualified'
          ? `${category.points} total maker points earned (${category.publicationPoints} on publication, ${accreditationPoints} on accreditation)`
          : `${category.publicationPoints} maker points on publication; ${accreditationPoints} more on accreditation`
      };
    });
    const threadCards = threadResult.rows
      .map((thread) => ({ ...sanitizePublicAuthor(thread), kind: 'thread' }));
    const feed = paperCards.concat(threadCards)
      .sort((left, right) => {
        const byDate = String(right.created_at).localeCompare(String(left.created_at));
        if (byDate !== 0) {
          return byDate;
        }
        return left.kind.localeCompare(right.kind) || Number(right.id) - Number(left.id);
      })
      .slice(0, 50);

    return res.render('index', {
      homeFilters: HOME_FILTERS,
      search: filters,
      feed
    });
  } catch (error) {
    return next(error);
  }
}

// Export the homepage handler for app.js and isolated route integration tests.
module.exports = {
  showHome
};
