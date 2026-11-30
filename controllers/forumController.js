'use strict';

// Import canonical forums, use the shared anonymity label, and query via libSQL.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS
} = require('../config/taxonomy');
const { createAnonymousAlias } = require('../utils/anonymous');
const { sanitizePublicAuthor } = require('../utils/anonymizer');
const {
  uploadBlobFiles,
  discardUploadedBlobs,
  removeStoredBlobs
} = require('../utils/blobStorage');

const academicDisciplinePlaceholders = ACADEMIC_SUBJECTS.map(() => '?').join(', ');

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

// Resolve the shared asynchronous connection or let Express handle setup errors.
function getDatabase(req) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.execute !== 'function') {
    throw new Error('Forum routes require an @libsql/client connection.');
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

async function getAccountPermissions(db, userId) {
  if (!Number.isSafeInteger(userId) || userId < 1) {
    return null;
  }
  const result = await db.execute({
    sql: 'SELECT role, is_admin FROM users WHERE id = ?',
    args: [userId]
  });
  return result.rows[0] || null;
}

function canModerateForum(account) {
  return Boolean(account &&
    (account.role === 'panel_member' || Number(account.is_admin) === 1));
}

function canDeleteOwnedContent(account, ownerId, userId) {
  return Boolean(account &&
    (Number(ownerId) === Number(userId) || canModerateForum(account)));
}

function getUploadedImages(req) {
  return Array.isArray(req.files) ? req.files : [];
}

// Render the categorized directory and latest standalone problem threads.
async function showForum(req, res, next) {
  const filters = readForumFilters(req, res);
  if (!filters) {
    return;
  }

  const threadSql = `
    SELECT thread.id, thread.title, thread.body_markdown, thread.discipline,
           thread.is_solved, thread.is_anonymous, thread.anon_alias, thread.created_at,
           CASE WHEN thread.is_anonymous = 1
             THEN COALESCE(thread.anon_alias, 'Anonymous Scholar')
             ELSE author.display_name
           END AS public_author_name,
           CASE WHEN thread.is_anonymous = 1 THEN NULL ELSE author.username
             END AS public_author_username,
           COALESCE(comment_counts.comment_count, 0) AS comment_count
    FROM threads thread
    JOIN users author ON author.id = thread.author_id
    LEFT JOIN (
      SELECT thread_id, COUNT(*) AS comment_count
      FROM comments
      WHERE thread_id IS NOT NULL
      GROUP BY thread_id
    ) comment_counts ON comment_counts.thread_id = thread.id
    WHERE (? IS NULL OR thread.discipline = ?)
      AND (
        ? = ''
        OR thread.title LIKE ? ESCAPE '\\'
        OR thread.body_markdown LIKE ? ESCAPE '\\'
        OR thread.discipline LIKE ? ESCAPE '\\'
      )
    ORDER BY thread.is_solved ASC, thread.created_at DESC, thread.id DESC
    LIMIT 100
  `;

  try {
    const db = getDatabase(req);
    const result = await db.execute({
      sql: threadSql,
      args: [
        filters.discipline, filters.discipline,
        filters.query, filters.pattern, filters.pattern, filters.pattern
      ]
    });
    return res.render('forum', {
      forumSearch: filters,
      threads: result.rows.map(sanitizePublicAuthor)
    });
  } catch (error) {
    return next(error);
  }
}

// Create a problem thread, storing optional images in Blob and the relation in libSQL.
async function createThread(req, res, next) {
  const isAnonymous = req.body.is_anonymous === true;
  const uploadedBlobUrls = [];
  let transaction;
  try {
    const db = getDatabase(req);
    const images = await uploadBlobFiles(getUploadedImages(req), 'forum-images', uploadedBlobUrls);
    transaction = await db.transaction('write');
    const result = await transaction.execute({
      sql: `
        INSERT INTO threads
          (author_id, title, body_markdown, discipline, is_anonymous, anon_alias)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
      args: [
        req.session.user.id,
        req.body.title.trim(),
        req.body.body_markdown.trim(),
        req.body.discipline,
        isAnonymous ? 1 : 0,
        isAnonymous ? createAnonymousAlias() : null
      ]
    });
    const threadId = Number(result.lastInsertRowid);
    for (const image of images) {
      await transaction.execute({
        sql: `
          INSERT INTO attachments (uploader_id, thread_id, blob_url, content_type)
          VALUES (?, ?, ?, ?)
        `,
        args: [req.session.user.id, threadId, image.url, image.contentType]
      });
    }
    await transaction.commit();
    transaction = null;
    return res.redirect(303, `/forum/${result.lastInsertRowid}`);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    await discardUploadedBlobs(uploadedBlobUrls);
    return next(error);
  }
}

// Load the thread and masked chronological discussion without exposing private IDs.
async function showThread(req, res, next) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }

  try {
    const db = getDatabase(req);
    const threadResult = await db.execute({
      sql: `
        SELECT thread.id, thread.author_id, thread.title, thread.body_markdown,
               thread.discipline, thread.is_solved, thread.is_anonymous,
               thread.anon_alias, thread.created_at,
               CASE WHEN thread.is_anonymous = 1
                 THEN COALESCE(thread.anon_alias, 'Anonymous Scholar')
                 ELSE author.display_name
               END AS public_author_name,
               CASE WHEN thread.is_anonymous = 1 THEN NULL ELSE author.username
                 END AS public_author_username
        FROM threads thread
        JOIN users author ON author.id = thread.author_id
        WHERE thread.id = ?
      `,
      args: [threadId]
    });
    const thread = threadResult.rows[0];
    if (!thread) {
      return res.status(404).type('text').send('Problem thread not found.');
    }

    const user = req.session && req.session.user;
    const [commentsResult, attachmentsResult, account] = await Promise.all([
      db.execute({
        sql: `
          SELECT comment.id, comment.author_id, comment.body_markdown,
                 comment.is_verified_solution, comment.is_anonymous,
                 comment.anon_alias, comment.created_at,
                 CASE WHEN comment.is_anonymous = 1
                   THEN COALESCE(comment.anon_alias, 'Anonymous Scholar')
                   ELSE author.display_name
                 END AS public_author_name,
                 CASE WHEN comment.is_anonymous = 1 THEN NULL ELSE author.username
                   END AS public_author_username
          FROM comments comment
          JOIN users author ON author.id = comment.author_id
          WHERE comment.thread_id = ?
          ORDER BY comment.is_verified_solution DESC, comment.created_at ASC, comment.id ASC
        `,
        args: [threadId]
      }),
      db.execute({
        sql: `
          SELECT id, thread_id, comment_id, blob_url, content_type, created_at
          FROM attachments
          WHERE thread_id = ?
             OR comment_id IN (SELECT id FROM comments WHERE thread_id = ?)
          ORDER BY id ASC
        `,
        args: [threadId, threadId]
      }),
      user ? getAccountPermissions(db, user.id) : Promise.resolve(null)
    ]);

    const attachmentsByCommentId = new Map();
    const threadAttachments = [];
    for (const attachment of attachmentsResult.rows) {
      if (attachment.comment_id === null || attachment.comment_id === undefined) {
        threadAttachments.push(attachment);
        continue;
      }
      const current = attachmentsByCommentId.get(Number(attachment.comment_id)) || [];
      current.push(attachment);
      attachmentsByCommentId.set(Number(attachment.comment_id), current);
    }

    const canMarkSolutions = Boolean(user && Number(user.id) === Number(thread.author_id));
    const canDeleteThread = Boolean(user &&
      canDeleteOwnedContent(account, thread.author_id, user.id));
    return res.render('thread-detail', {
      thread: {
        ...sanitizePublicAuthor(thread),
        attachments: threadAttachments
      },
      comments: commentsResult.rows.map((comment) => ({
        ...sanitizePublicAuthor(comment),
        attachments: attachmentsByCommentId.get(Number(comment.id)) || [],
        canDelete: Boolean(user &&
          canDeleteOwnedContent(account, comment.author_id, user.id))
      })),
      canMarkSolutions,
      canDeleteThread
    });
  } catch (error) {
    return next(error);
  }
}

// Add a reply to the chosen thread while preserving private commenter identity.
async function createComment(req, res, next) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }

  const isAnonymous = req.body.is_anonymous === true;
  const uploadedBlobUrls = [];
  let transaction;
  try {
    const db = getDatabase(req);
    const threadResult = await db.execute({
      sql: 'SELECT id FROM threads WHERE id = ?',
      args: [threadId]
    });
    if (threadResult.rows.length === 0) {
      return res.status(404).type('text').send('Problem thread not found.');
    }

    const images = await uploadBlobFiles(getUploadedImages(req), 'forum-images', uploadedBlobUrls);
    transaction = await db.transaction('write');
    const currentThread = await transaction.execute({
      sql: 'SELECT id FROM threads WHERE id = ?',
      args: [threadId]
    });
    if (currentThread.rows.length === 0) {
      await transaction.rollback();
      transaction = null;
      await discardUploadedBlobs(uploadedBlobUrls);
      return res.status(404).type('text').send('Problem thread not found.');
    }

    const result = await transaction.execute({
      sql: `
        INSERT INTO comments
          (author_id, thread_id, body_markdown, is_anonymous, anon_alias)
        VALUES (?, ?, ?, ?, ?)
      `,
      args: [
        req.session.user.id,
        threadId,
        req.body.body_markdown.trim(),
        isAnonymous ? 1 : 0,
        isAnonymous ? createAnonymousAlias() : null
      ]
    });
    const commentId = Number(result.lastInsertRowid);
    for (const image of images) {
      await transaction.execute({
        sql: `
          INSERT INTO attachments (uploader_id, comment_id, blob_url, content_type)
          VALUES (?, ?, ?, ?)
        `,
        args: [req.session.user.id, commentId, image.url, image.contentType]
      });
    }
    await transaction.commit();
    transaction = null;
    return res.redirect(303, `/forum/${threadId}`);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    await discardUploadedBlobs(uploadedBlobUrls);
    return next(error);
  }
}

// Let only the thread author select one verified solution and mark the thread solved.
async function markVerifiedSolution(req, res, next) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }
  const commentId = readRouteId(req, res, 'commentId');
  if (commentId === null) {
    return;
  }

  let transaction;
  try {
    const db = getDatabase(req);
    transaction = await db.transaction('write');
    const threadResult = await transaction.execute({
      sql: 'SELECT id, author_id FROM threads WHERE id = ?',
      args: [threadId]
    });
    const thread = threadResult.rows[0];
    if (!thread) {
      await transaction.rollback();
      return res.status(404).type('text').send('Problem thread not found.');
    } else if (Number(thread.author_id) !== Number(req.session.user.id)) {
      await transaction.rollback();
      return res.status(403).type('text').send('Only the thread author may verify a solution.');
    }

    const commentResult = await transaction.execute({
      sql: 'SELECT id FROM comments WHERE id = ? AND thread_id = ?',
      args: [commentId, threadId]
    });
    if (commentResult.rows.length === 0) {
      await transaction.rollback();
      return res.status(404).type('text').send('That comment does not belong to this thread.');
    }

    await transaction.execute({
      sql: 'UPDATE comments SET is_verified_solution = 0 WHERE thread_id = ? AND is_verified_solution = 1',
      args: [threadId]
    });
    const update = await transaction.execute({
      sql: 'UPDATE comments SET is_verified_solution = 1 WHERE id = ? AND thread_id = ?',
      args: [commentId, threadId]
    });
    if (Number(update.rowsAffected) !== 1) {
      throw new Error(`Comment ${commentId} could not be marked as a solution.`);
    }
    await transaction.execute({
      sql: 'UPDATE threads SET is_solved = 1 WHERE id = ?',
      args: [threadId]
    });
    await transaction.commit();
    return res.redirect(303, `/forum/${threadId}`);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    return next(error);
  }
}

// Delete a thread only for its owner or a persisted administrator/panel moderator.
async function deleteThread(req, res, next) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }

  let transaction;
  let blobUrls = [];
  try {
    const db = getDatabase(req);
    transaction = await db.transaction('write');
    const threadResult = await transaction.execute({
      sql: 'SELECT author_id FROM threads WHERE id = ?',
      args: [threadId]
    });
    const thread = threadResult.rows[0];
    if (!thread) {
      await transaction.rollback();
      return res.status(404).type('text').send('Problem thread not found.');
    }

    const account = await getAccountPermissions(transaction, req.session.user.id);
    if (!canDeleteOwnedContent(account, thread.author_id, req.session.user.id)) {
      await transaction.rollback();
      return res.status(403).type('text').send('You may delete only your own thread.');
    }

    const attachmentResult = await transaction.execute({
      sql: `
        SELECT blob_url
        FROM attachments
        WHERE thread_id = ?
           OR comment_id IN (SELECT id FROM comments WHERE thread_id = ?)
      `,
      args: [threadId, threadId]
    });
    blobUrls = attachmentResult.rows.map((attachment) => attachment.blob_url);
    await transaction.execute({
      sql: `
        DELETE FROM attachments
        WHERE thread_id = ?
           OR comment_id IN (SELECT id FROM comments WHERE thread_id = ?)
      `,
      args: [threadId, threadId]
    });
    await transaction.execute({
      sql: 'DELETE FROM comments WHERE thread_id = ?',
      args: [threadId]
    });
    const result = await transaction.execute({
      sql: 'DELETE FROM threads WHERE id = ?',
      args: [threadId]
    });
    if (Number(result.rowsAffected) !== 1) {
      throw new Error(`Problem thread ${threadId} could not be deleted.`);
    }
    await transaction.commit();
    transaction = null;
    await removeStoredBlobs(blobUrls);
    return res.redirect(303, '/forum');
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    return next(error);
  }
}

// Delete a reply only for its author or a persisted administrator/panel moderator.
async function deleteComment(req, res, next) {
  const threadId = readRouteId(req, res, 'id');
  if (threadId === null) {
    return;
  }
  const commentId = readRouteId(req, res, 'commentId');
  if (commentId === null) {
    return;
  }

  let transaction;
  let blobUrls = [];
  try {
    const db = getDatabase(req);
    transaction = await db.transaction('write');
    const commentResult = await transaction.execute({
      sql: `
        SELECT author_id, is_verified_solution
        FROM comments
        WHERE id = ? AND thread_id = ?
      `,
      args: [commentId, threadId]
    });
    const comment = commentResult.rows[0];
    if (!comment) {
      await transaction.rollback();
      return res.status(404).type('text').send('That reply does not belong to this thread.');
    }

    const account = await getAccountPermissions(transaction, req.session.user.id);
    if (!canDeleteOwnedContent(account, comment.author_id, req.session.user.id)) {
      await transaction.rollback();
      return res.status(403).type('text').send('You may delete only your own reply.');
    }

    const attachmentResult = await transaction.execute({
      sql: 'SELECT blob_url FROM attachments WHERE comment_id = ?',
      args: [commentId]
    });
    blobUrls = attachmentResult.rows.map((attachment) => attachment.blob_url);
    await transaction.execute({
      sql: 'DELETE FROM attachments WHERE comment_id = ?',
      args: [commentId]
    });
    if (Number(comment.is_verified_solution) === 1) {
      await transaction.execute({
        sql: 'UPDATE threads SET is_solved = 0 WHERE id = ?',
        args: [threadId]
      });
    }
    await transaction.execute({
      sql: 'DELETE FROM comments WHERE id = ? AND thread_id = ?',
      args: [commentId, threadId]
    });
    await transaction.commit();
    transaction = null;
    await removeStoredBlobs(blobUrls);
    return res.redirect(303, `/forum/${threadId}`);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    return next(error);
  }
}

// Export the route handlers and auth guard for the forum router.
module.exports = {
  requireAuthenticatedUser,
  showForum,
  createThread,
  showThread,
  createComment,
  markVerifiedSolution,
  deleteThread,
  deleteComment
};
