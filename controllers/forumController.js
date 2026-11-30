'use strict';

// Import canonical forums, use the shared anonymity label, and cache SQL per database.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS
} = require('../config/taxonomy');
const { createAnonymousAlias } = require('../utils/anonymous');
const { sanitizePublicAuthor } = require('../utils/anonymizer');
const statementsByDatabase = new WeakMap();

// Prepare directory, detail, comment, creation, and verified-solution statements.
function prepareStatements(db) {
  return {
    getForumThreads: db.prepare(`
      SELECT thread.id, thread.title, thread.body_markdown, thread.discipline,
             thread.is_solved, thread.is_anonymous, thread.anon_alias, thread.created_at,
             CASE WHEN thread.is_anonymous = 1
               THEN COALESCE(thread.anon_alias, 'Anonymous Scholar')
               ELSE author.display_name
             END AS public_author_name,
             CASE WHEN thread.is_anonymous = 1 THEN NULL ELSE author.username END
               AS public_author_username,
             COALESCE(comment_counts.comment_count, 0) AS comment_count
      FROM threads thread
      JOIN users author ON author.id = thread.author_id
      LEFT JOIN (
        SELECT thread_id, COUNT(*) AS comment_count
        FROM comments
        WHERE thread_id IS NOT NULL
        GROUP BY thread_id
      ) comment_counts ON comment_counts.thread_id = thread.id
      WHERE (@discipline IS NULL OR thread.discipline = @discipline)
        AND (
          @query = ''
          OR thread.title LIKE @pattern ESCAPE '\\'
          OR thread.body_markdown LIKE @pattern ESCAPE '\\'
          OR thread.discipline LIKE @pattern ESCAPE '\\'
        )
      ORDER BY thread.is_solved ASC, thread.created_at DESC, thread.id DESC
      LIMIT 100
    `),
    getThread: db.prepare(`
      SELECT thread.id, thread.author_id, thread.title, thread.body_markdown,
             thread.discipline, thread.is_solved, thread.is_anonymous,
             thread.anon_alias, thread.created_at,
             CASE WHEN thread.is_anonymous = 1
               THEN COALESCE(thread.anon_alias, 'Anonymous Scholar')
               ELSE author.display_name
             END AS public_author_name,
             CASE WHEN thread.is_anonymous = 1 THEN NULL ELSE author.username END
               AS public_author_username
      FROM threads thread
      JOIN users author ON author.id = thread.author_id
      WHERE thread.id = ?
    `),
    getThreadComments: db.prepare(`
      SELECT comment.id, comment.author_id, comment.body_markdown,
             comment.is_verified_solution, comment.is_anonymous,
             comment.anon_alias, comment.created_at,
             CASE WHEN comment.is_anonymous = 1
               THEN COALESCE(comment.anon_alias, 'Anonymous Scholar')
               ELSE author.display_name
             END AS public_author_name,
             CASE WHEN comment.is_anonymous = 1 THEN NULL ELSE author.username END
               AS public_author_username
      FROM comments comment
      JOIN users author ON author.id = comment.author_id
      WHERE comment.thread_id = ?
      ORDER BY comment.is_verified_solution DESC, comment.created_at ASC, comment.id ASC
    `),
    insertThread: db.prepare(`
      INSERT INTO threads
        (author_id, title, body_markdown, discipline, is_anonymous, anon_alias)
      VALUES
        (@authorId, @title, @body, @discipline, @isAnonymous, @anonAlias)
    `),
    insertComment: db.prepare(`
      INSERT INTO comments
        (author_id, thread_id, body_markdown, is_anonymous, anon_alias)
      VALUES
        (@authorId, @threadId, @body, @isAnonymous, @anonAlias)
    `),
    getThreadOwner: db.prepare('SELECT id, author_id FROM threads WHERE id = ?'),
    getCommentForThread: db.prepare(`
      SELECT id, thread_id, is_verified_solution
      FROM comments
      WHERE id = ? AND thread_id = ?
    `),
    clearVerifiedSolutions: db.prepare(`
      UPDATE comments
      SET is_verified_solution = 0
      WHERE thread_id = ? AND is_verified_solution = 1
    `),
    markVerifiedSolution: db.prepare(`
      UPDATE comments
      SET is_verified_solution = 1
      WHERE id = ? AND thread_id = ?
    `),
    markThreadSolved: db.prepare('UPDATE threads SET is_solved = 1 WHERE id = ?')
  };
}

// Reuse prepared statements without crossing database connections.
function getStatements(db) {
  if (!statementsByDatabase.has(db)) {
    statementsByDatabase.set(db, prepareStatements(db));
  }
  return statementsByDatabase.get(db);
}

// Escape LIKE wildcards so searches treat user text as a phrase, not a pattern.
function escapeLikeTerm(term) {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

// Validate the optional directory search text and canonical discipline filter.
function readForumFilters(req, res) {
  const query = req.query || {};
  const rawTerm = query.q === undefined ? '' : query.q;
  const rawDiscipline = query.discipline === undefined ? '' : query.discipline;

  if (typeof rawTerm !== 'string' || rawTerm.trim().length > 200) {
    res.status(400).type('text').send('Forum search text must be 200 characters or fewer.');
    return null;
  } else if (typeof rawDiscipline !== 'string') {
    res.status(400).type('text').send('Choose one forum discipline.');
    return null;
  }

  const discipline = rawDiscipline.trim();
  const knownDiscipline = discipline === '' ||
    ACADEMIC_SUBJECTS.includes(discipline) ||
    INTERNATIONAL_OLYMPIADS.some((event) => event.code === discipline);
  if (!knownDiscipline) {
    res.status(400).type('text').send('Choose a canonical academic subject or Olympiad.');
    return null;
  }

  const term = rawTerm.trim();
  return {
    term,
    discipline: discipline || null,
    query: term,
    pattern: `%${escapeLikeTerm(term)}%`
  };
}

// Resolve the shared connection and return an explicit response if setup is incomplete.
function getDatabase(req, res) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.prepare !== 'function') {
    console.error('Forum route has no configured SQLite database connection.');
    res.status(500).type('text').send('The problem forum is temporarily unavailable.');
    return null;
  }
  return db;
}

// Require a real session user before accepting new threads, comments, or solution marks.
function requireAuthenticatedUser(req, res, next) {
  const user = req.session && req.session.user;
  if (!user || !Number.isSafeInteger(user.id) || user.id < 1) {
    return res.redirect('/auth/login');
  }
  return next();
}

// Validate route IDs as positive safe decimal integers before database access.
function readRouteId(req, res, fieldName) {
  const value = req.params[fieldName];
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    res.status(400).type('text').send(`${fieldName} must be a positive integer.`);
    return null;
  }

  const id = Number(value);
  if (!Number.isSafeInteger(id)) {
    res.status(400).type('text').send(`${fieldName} must be a positive safe integer.`);
    return null;
  }
  return id;
}

// Render the categorized directory and the latest solved/open standalone threads.
function showForum(req, res) {
  const filters = readForumFilters(req, res);
  if (!filters) {
    return;
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const threads = getStatements(db).getForumThreads.all({
      discipline: filters.discipline,
      query: filters.query,
      pattern: filters.pattern
    });
    return res.render('forum', {
      forumSearch: filters,
      threads
    });
  } catch (error) {
    console.error('Problem forum directory could not be loaded.', error);
    return res.status(500).type('text').send('The problem forum could not be loaded.');
  }
}

// Create a no-upload problem thread and privately retain its author ID.
function createThread(req, res) {
  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  const isAnonymous = req.body.is_anonymous === true;
  try {
    const result = getStatements(db).insertThread.run({
      authorId: req.session.user.id,
      title: req.body.title.trim(),
      body: req.body.body_markdown.trim(),
      discipline: req.body.discipline,
      isAnonymous: isAnonymous ? 1 : 0,
      anonAlias: isAnonymous ? createAnonymousAlias() : null
    });
    return res.redirect(303, `/forum/${result.lastInsertRowid}`);
  } catch (error) {
    console.error('Problem thread could not be created.', error);
    return res.status(500).type('text').send('The problem thread could not be created.');
  }
}

// Load the thread and its masked, chronological discussion without exposing private IDs.
function showThread(req, res) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const statements = getStatements(db);
    const thread = statements.getThread.get(threadId);
    if (!thread) {
      return res.status(404).type('text').send('Problem thread not found.');
    }

    const user = req.session && req.session.user;
    const comments = statements.getThreadComments.all(threadId);
    // Check ownership before removing private IDs from the records sent to EJS.
    const canMarkSolutions = Boolean(user && user.id === thread.author_id);
    return res.render('thread-detail', {
      thread: sanitizePublicAuthor(thread),
      comments: comments.map(sanitizePublicAuthor),
      canMarkSolutions
    });
  } catch (error) {
    console.error('Problem thread could not be loaded.', error);
    return res.status(500).type('text').send('The problem discussion could not be loaded.');
  }
}

// Add a reply to the chosen thread while preserving private commenter identity.
function createComment(req, res) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  const statements = getStatements(db);
  if (!statements.getThreadOwner.get(threadId)) {
    return res.status(404).type('text').send('Problem thread not found.');
  }

  const isAnonymous = req.body.is_anonymous === true;
  try {
    statements.insertComment.run({
      authorId: req.session.user.id,
      threadId,
      body: req.body.body_markdown.trim(),
      isAnonymous: isAnonymous ? 1 : 0,
      anonAlias: isAnonymous ? createAnonymousAlias() : null
    });
    return res.redirect(303, `/forum/${threadId}`);
  } catch (error) {
    console.error('Problem-thread comment could not be saved.', error);
    return res.status(500).type('text').send('Your comment could not be saved.');
  }
}

// Let only the thread author select one verified solution and mark the thread solved.
function markVerifiedSolution(req, res) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }
  const commentId = readRouteId(req, res, 'commentId');
  if (commentId === null) {
    return;
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const result = db.transaction(() => {
      const statements = getStatements(db);
      const thread = statements.getThreadOwner.get(threadId);
      if (!thread) {
        return { kind: 'not-found' };
      } else if (thread.author_id !== req.session.user.id) {
        return { kind: 'forbidden' };
      }

      const comment = statements.getCommentForThread.get(commentId, threadId);
      if (!comment) {
        return { kind: 'comment-not-found' };
      }

      statements.clearVerifiedSolutions.run(threadId);
      const update = statements.markVerifiedSolution.run(commentId, threadId);
      if (update.changes !== 1) {
        throw new Error(`Comment ${commentId} could not be marked as a solution.`);
      }
      statements.markThreadSolved.run(threadId);
      return { kind: 'saved' };
    })();

    if (result.kind === 'not-found') {
      return res.status(404).type('text').send('Problem thread not found.');
    } else if (result.kind === 'forbidden') {
      return res.status(403).type('text').send('Only the thread author may verify a solution.');
    } else if (result.kind === 'comment-not-found') {
      return res.status(404).type('text').send('That comment does not belong to this thread.');
    }
    return res.redirect(303, `/forum/${threadId}`);
  } catch (error) {
    console.error('Verified solution could not be saved.', error);
    return res.status(500).type('text').send('The verified solution could not be saved.');
  }
}

// Export the route handlers and auth guard for the forum router.
module.exports = {
  requireAuthenticatedUser,
  showForum,
  createThread,
  showThread,
  createComment,
  markVerifiedSolution
};
