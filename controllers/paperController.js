'use strict';

// Keep persisted standing synchronized when peer consensus changes accreditation.
const { recalculateUserStanding } = require('../utils/pointsEngine');
const { createAnonymousAlias } = require('../utils/anonymous');
const { sanitizePublicAuthor } = require('../utils/anonymizer');
const {
  uploadBlobFile,
  uploadBlobFiles,
  discardUploadedBlobs,
  removeStoredBlob
} = require('../utils/blobStorage');
const taxonomy = require('../config/taxonomy');
const fs = require('node:fs/promises');
const path = require('node:path');
const { del } = require('@vercel/blob');

const USER_AFFILIATIONS = taxonomy.USER_AFFILIATIONS || Object.freeze([
  'PSHS - Main Campus (Diliman)',
  'PSHS - Ilocos Region Campus',
  'PSHS - Cagayan Valley Campus',
  'PSHS - Cordillera Administrative Region Campus',
  'PSHS - Central Luzon Campus',
  'PSHS - Calabarzon Region Campus',
  'PSHS - MIMAROPA Region Campus',
  'PSHS - Bicol Region Campus',
  'PSHS - Western Visayas Campus',
  'PSHS - Central Visayas Campus',
  'PSHS - Eastern Visayas Campus',
  'PSHS - Negros Island Region Campus',
  'PSHS - Central Mindanao Campus',
  'PSHS - Southern Mindanao Campus',
  'PSHS - SOCCSKSARGEN Region Campus',
  'PSHS - Caraga Region Campus',
  'PSHS - Zamboanga Peninsula Region Campus',
  'Teacher / Faculty',
  'Outsider / Guest'
]);

// Read the shared asynchronous libSQL connection supplied by app.js.
function getDatabase(req) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.execute !== 'function') {
    throw new Error('The papers router requires an @libsql/client connection.');
  }
  return db;
}

// Resolve and validate the paper id before issuing a paper-specific query.
function readPaperId(req, res) {
  const paperId = Number(req.params.id);
  if (!Number.isSafeInteger(paperId) || paperId < 1) {
    res.status(400).type('text').send('Paper ID must be a positive integer.');
    return null;
  }
  return paperId;
}

let commentSchemaChecked = false;
let paperAffiliationSchemaChecked = false;

// Ensure parent_comment_id exists on live Turso databases even before init-db is re-run.
async function ensureCommentParentColumn(db) {
  if (commentSchemaChecked) {
    return;
  }
  const info = await db.execute({ sql: 'PRAGMA table_info(comments)', args: [] });
  const hasParentColumn = info.rows.some((column) => column.name === 'parent_comment_id');
  if (!hasParentColumn) {
    await db.execute({
      sql: 'ALTER TABLE comments ADD COLUMN parent_comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE',
      args: []
    });
  }
  commentSchemaChecked = true;
}

// Ensure affiliation and batch_year exist on live Turso papers table.
async function ensurePaperAffiliationColumns(db) {
  if (paperAffiliationSchemaChecked) {
    return;
  }
  const info = await db.execute({ sql: 'PRAGMA table_info(papers)', args: [] });
  if (!info.rows.some((column) => column.name === 'affiliation')) {
    await db.execute({
      sql: 'ALTER TABLE papers ADD COLUMN affiliation TEXT',
      args: []
    });
  }
  if (!info.rows.some((column) => column.name === 'batch_year')) {
    await db.execute({
      sql: 'ALTER TABLE papers ADD COLUMN batch_year INTEGER',
      args: []
    });
  }
  paperAffiliationSchemaChecked = true;
}

// Parse and validate a comment ID parameter from the route URL.
function readCommentId(req, res) {
  const commentId = Number(req.params.commentId);
  if (!Number.isSafeInteger(commentId) || commentId < 1) {
    res.status(400).type('text').send('Comment ID must be a positive integer.');
    return null;
  }
  return commentId;
}

// Group flat SQL comment rows into top-level threads with nested replies and safe flags.
function buildCommentTree(rows, currentUser, paperAuthorId) {
  const currentUserId = currentUser ? Number(currentUser.id) : null;
  const isAdmin = Boolean(currentUser && Number(currentUser.is_admin) === 1);
  const topLevel = [];
  const byId = new Map();

  for (const row of rows) {
    const commentAuthorId = Number(row.author_id);
    const formatted = sanitizePublicAuthor({
      id: Number(row.id),
      parent_comment_id: row.parent_comment_id ? Number(row.parent_comment_id) : null,
      body_markdown: row.body_markdown,
      is_anonymous: Number(row.is_anonymous),
      created_at: row.created_at,
      public_author_name: row.public_author_name,
      public_author_username: row.public_author_username,
      is_paper_author: commentAuthorId === Number(paperAuthorId),
      can_delete: Boolean(
        currentUserId !== null &&
        (currentUserId === commentAuthorId || currentUserId === Number(paperAuthorId) || isAdmin)
      ),
      replies: []
    });
    byId.set(formatted.id, formatted);
  }

  for (const comment of byId.values()) {
    if (comment.parent_comment_id && byId.has(comment.parent_comment_id)) {
      byId.get(comment.parent_comment_id).replies.push(comment);
    } else {
      topLevel.push(comment);
    }
  }

  // Keep replies chronological inside each thread while top-level comments stay newest-first.
  for (const comment of topLevel) {
    comment.replies.sort((a, b) => a.id - b.id);
  }

  return topLevel;
}

// Upload one in-memory file and persist its returned public URL.
async function getUploadReference(req, fieldName, directory, uploadedBlobUrls) {
  const fileList = req.files && req.files[fieldName];
  if (!fileList || fileList.length === 0) {
    return { path: null, type: null };
  }

  const file = fileList[0];
  if (!Buffer.isBuffer(file.buffer)) {
    throw new Error(`The ${fieldName} upload is missing its in-memory file buffer.`);
  }
  const uploaded = await uploadBlobFile(file, directory, uploadedBlobUrls);
  return {
    path: uploaded.url,
    type: uploaded.contentType
  };
}

// Check upload presence without sending buffers to Blob before validation.
function hasUploadedFile(req, fieldName) {
  return Boolean(req.files && req.files[fieldName] && req.files[fieldName].length > 0);
}

function getUploadedImages(req) {
  return req.files && Array.isArray(req.files.image_files)
    ? req.files.image_files
    : [];
}

// Build plain-text citation data using only public author attribution.
function buildCitations(paper) {
  const author = paper.public_author_name || 'Anonymous Scholar';
  const title = String(paper.title).replace(/[\r\n]/g, ' ').trim();
  const safeAuthor = String(author).replace(/[\r\n{}]/g, ' ').trim();
  const safeTitle = title.replace(/[{}]/g, '');
  const year = String(paper.created_at).slice(0, 4);

  return {
    bibtex: `@misc{paper-${paper.id},\n  author = {${safeAuthor}},\n  title = {${safeTitle}},\n  year = {${year}},\n  howpublished = {${paper.discipline} reviewer in ${paper.archive_name || 'La Codex Agham'}}\n}`,
    apa: `${author} (${year}). ${title}. ${paper.archive_name || 'La Codex Agham'}.`
  };
}

// Render the upload form with taxonomy and branding locals already provided by app.js.
async function showCompose(req, res, next) {
  try {
    let currentUser = req.session && req.session.user ? { ...req.session.user } : null;
    if (currentUser && !currentUser.affiliation) {
      const db = getDatabase(req);
      const userResult = await db.execute({
        sql: 'SELECT affiliation, batch_year FROM users WHERE id = ? LIMIT 1',
        args: [currentUser.id]
      });
      const row = userResult.rows[0];
      if (row) {
        currentUser.affiliation = row.affiliation || '';
        currentUser.batch_year = Number(row.batch_year) >= 2000 ? Number(row.batch_year) : '';
      }
    }
    return res.render('compose', {
      currentUser,
      userAffiliations: USER_AFFILIATIONS
    });
  } catch (error) {
    return next(error);
  }
}

// Publish the validated manuscript immediately and award its publication points.
async function createPaper(req, res, next) {
  const bodyMarkdown = typeof req.body.body_markdown === 'string'
    ? req.body.body_markdown.trim()
    : '';
  const imageFiles = getUploadedImages(req);
  const hasContent = bodyMarkdown !== '' ||
    hasUploadedFile(req, 'document_file') ||
    hasUploadedFile(req, 'media_file') ||
    imageFiles.length > 0;

  if (!hasContent) {
    return res.status(400).type('text').send('Add manuscript text, a document, or media before submitting.');
  }

  const submittedAffiliation = typeof req.body.affiliation === 'string'
    ? req.body.affiliation.trim()
    : '';
  const rawBatchYear = typeof req.body.batch_year === 'string'
    ? req.body.batch_year.trim()
    : '';

  if (submittedAffiliation && !USER_AFFILIATIONS.includes(submittedAffiliation)) {
    return res.status(400).type('text').send('Select a valid campus or role affiliation.');
  }
  if (rawBatchYear !== '' &&
      (!/^\d{4}$/.test(rawBatchYear) || Number(rawBatchYear) < 2000 || Number(rawBatchYear) > 2100)) {
    return res.status(400).type('text').send('Batch year must be a four-digit year between 2000 and 2100.');
  }

  const uploadedBlobUrls = [];
  const isAnonymous = req.body.is_anonymous === true;
  let transaction;
  try {
    const db = getDatabase(req);
    await ensurePaperAffiliationColumns(db);

    let affiliation = submittedAffiliation || null;
    let batchYear = rawBatchYear !== '' ? Number(rawBatchYear) : null;
    if (!affiliation) {
      const authorRow = await db.execute({
        sql: 'SELECT affiliation, batch_year FROM users WHERE id = ? LIMIT 1',
        args: [req.session.user.id]
      });
      if (authorRow.rows[0]) {
        affiliation = authorRow.rows[0].affiliation || null;
        if (batchYear === null && Number(authorRow.rows[0].batch_year) >= 2000) {
          batchYear = Number(authorRow.rows[0].batch_year);
        }
      }
    }

    const document = await getUploadReference(
      req,
      'document_file',
      'docs',
      uploadedBlobUrls
    );
    const media = await getUploadReference(req, 'media_file', 'media', uploadedBlobUrls);
    const thumbnail = await getUploadReference(
      req,
      'thumbnail_file',
      'thumbnails',
      uploadedBlobUrls
    );
    const images = await uploadBlobFiles(imageFiles, 'paper-images', uploadedBlobUrls);
    transaction = await db.transaction('write');
    const result = await transaction.execute({
      sql: `
        INSERT INTO papers
          (author_id, title, abstract, body_markdown, track, category, discipline,
           affiliation, batch_year, file_path, file_type, media_path, media_type,
           thumbnail_path, review_status, is_anonymous, anon_alias)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_panel', ?, ?)
      `,
      args: [
        req.session.user.id,
        req.body.title.trim(),
        req.body.abstract.trim(),
        bodyMarkdown,
        req.body.track,
        req.body.category,
        req.body.discipline,
        affiliation,
        batchYear,
        document.path,
        document.type,
        media.path,
        media.type,
        thumbnail.path,
        isAnonymous ? 1 : 0,
        isAnonymous ? createAnonymousAlias() : null
      ]
    });
    for (const image of images) {
      await transaction.execute({
        sql: `
          INSERT INTO attachments (uploader_id, paper_id, blob_url, content_type)
          VALUES (?, ?, ?, ?)
        `,
        args: [req.session.user.id, Number(result.lastInsertRowid), image.url, image.contentType]
      });
    }

    await recalculateUserStanding(db, Number(req.session.user.id), transaction);
    await transaction.commit();
    transaction = null;
    return res.redirect(303, `/papers/${result.lastInsertRowid}`);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    await discardUploadedBlobs(uploadedBlobUrls);
    return next(error);
  }
}

// Load the paper, masked community reviews, panel evaluations, and user permissions.
async function showPaper(req, res, next) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    return;
  }

  try {
    const db = getDatabase(req);
    await ensurePaperAffiliationColumns(db);
    const paperResult = await db.execute({
      sql: `
        SELECT p.*,
               COALESCE(p.affiliation, author.affiliation) AS affiliation,
               COALESCE(p.batch_year, CASE WHEN author.batch_year >= 2000 THEN author.batch_year ELSE NULL END) AS batch_year,
               CASE WHEN p.is_anonymous = 1
                 THEN COALESCE(p.anon_alias, 'Anonymous Scholar')
                 ELSE author.display_name
               END AS public_author_name,
               CASE WHEN p.is_anonymous = 1 THEN NULL ELSE author.username
                 END AS public_author_username
        FROM papers p
        JOIN users author ON author.id = p.author_id
        WHERE p.id = ?
      `,
      args: [paperId]
    });
    const paper = paperResult.rows[0];
    if (!paper) {
      return res.status(404).type('text').send('Paper not found.');
    }

    const user = req.session.user || null;
    const isAuthor = Boolean(user && Number(user.id) === Number(paper.author_id));
    const canDeletePaper = Boolean(
      isAuthor || (user && (user.role === 'admin' || Number(user.is_admin) === 1))
    );
    await ensureCommentParentColumn(db);

    const [
      reviewResult,
      countResult,
      evaluationResult,
      attachmentResult,
      reviewedResult,
      commentResult
    ] = await Promise.all([
      db.execute({
        sql: `
          SELECT review.id, review.verdict, review.rubric_accuracy,
                 review.rubric_clarity, review.feedback_markdown,
                 review.is_anonymous, review.anon_alias, review.created_at,
                 CASE WHEN review.is_anonymous = 1
                   THEN COALESCE(review.anon_alias, 'Anonymous Scholar')
                   ELSE reviewer.display_name
                 END AS public_reviewer_name,
                 CASE WHEN review.is_anonymous = 1 THEN NULL ELSE reviewer.username
                   END AS public_reviewer_username
          FROM peer_reviews review
          JOIN users reviewer ON reviewer.id = review.reviewer_id
          WHERE review.paper_id = ?
          ORDER BY review.created_at DESC, review.id DESC
        `,
        args: [paperId]
      }),
      db.execute({
        sql: `
          SELECT
            COALESCE(SUM(CASE WHEN verdict = 'positive' THEN 1 ELSE 0 END), 0)
              AS positive_count,
            COALESCE(SUM(CASE WHEN verdict = 'needs_revision' THEN 1 ELSE 0 END), 0)
              AS revision_count
          FROM peer_reviews
          WHERE paper_id = ?
        `,
        args: [paperId]
      }),
      db.execute({
        sql: `
          SELECT evaluation.org_affiliation, evaluation.score_rigor,
                 evaluation.score_clarity, evaluation.score_originality,
                 evaluation.decision, evaluation.remarks, evaluation.evaluated_at,
                 panelist.display_name AS panelist_name,
                 panelist.username AS panelist_username
          FROM panel_evaluations evaluation
          JOIN users panelist ON panelist.id = evaluation.panelist_id
          WHERE evaluation.paper_id = ?
          ORDER BY evaluation.evaluated_at DESC, evaluation.id DESC
        `,
        args: [paperId]
      }),
      db.execute({
        sql: `
          SELECT id, blob_url, content_type, created_at
          FROM attachments
          WHERE paper_id = ?
          ORDER BY id ASC
        `,
        args: [paperId]
      }),
      user
        ? db.execute({
          sql: 'SELECT 1 FROM peer_reviews WHERE paper_id = ? AND reviewer_id = ?',
          args: [paperId, user.id]
        })
        : Promise.resolve({ rows: [] }),
      db.execute({
        sql: `
          SELECT c.id, c.author_id, c.parent_comment_id, c.body_markdown,
                 c.is_anonymous, c.created_at,
                 CASE WHEN c.is_anonymous = 1
                   THEN COALESCE(c.anon_alias, 'Anonymous Scholar')
                   ELSE commenter.display_name
                 END AS public_author_name,
                 CASE WHEN c.is_anonymous = 1 THEN NULL ELSE commenter.username
                   END AS public_author_username
          FROM comments c
          JOIN users commenter ON commenter.id = c.author_id
          WHERE c.paper_id = ?
          ORDER BY c.created_at DESC, c.id DESC
        `,
        args: [paperId]
      })
    ]);

    const comments = buildCommentTree(commentResult.rows, user, paper.author_id);

    const peerCounts = countResult.rows[0];
    const revisionCount = Number(peerCounts.revision_count);
    const positiveCount = Number(peerCounts.positive_count);
    const revisionRequestedByPeers = revisionCount >= 2 || revisionCount > positiveCount;
    const citations = buildCitations({
      ...paper,
      archive_name: res.locals.archiveName
    });
    // Keep the private author ID for the permission check above, not for the EJS locals.
    const publicPaper = sanitizePublicAuthor(paper);

    return res.render('paper-detail', {
      paper: publicPaper,
      paperAttachments: attachmentResult.rows,
      peerReviews: reviewResult.rows.map(sanitizePublicAuthor),
      panelEvaluations: evaluationResult.rows,
      peerCounts,
      citations,
      comments,
      commentCount: commentResult.rows.length,
      currentUser: user,
      isAuthor,
      canDeletePaper,
      canReview: Boolean(user && !isAuthor),
      hasReviewed: reviewedResult.rows.length > 0,
      canRevise: Boolean(isAuthor && paper.review_status === 'needs_revision'),
      revisionRequestedByPeers
    });
  } catch (error) {
    return next(error);
  }
}

// Save one review and apply the peer-consensus revision recommendation transactionally.
async function submitPeerReview(req, res, next) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    return;
  }

  let transaction;
  try {
    const db = getDatabase(req);
    const paperResult = await db.execute({
      sql: 'SELECT id, author_id FROM papers WHERE id = ?',
      args: [paperId]
    });
    const paper = paperResult.rows[0];
    if (!paper) {
      return res.status(404).type('text').send('Paper not found.');
    }

    const reviewerId = req.session.user.id;
    if (Number(reviewerId) === Number(paper.author_id)) {
      return res.status(403).type('text').send('Authors cannot peer-review their own paper.');
    }

    transaction = await db.transaction('write');
    const existing = await transaction.execute({
      sql: 'SELECT 1 FROM peer_reviews WHERE paper_id = ? AND reviewer_id = ?',
      args: [paperId, reviewerId]
    });
    if (existing.rows.length > 0) {
      await transaction.commit();
      return res.status(409).type('text').send('You have already submitted a peer review for this paper.');
    }

    const isAnonymous = req.body.is_anonymous === true;
    await transaction.execute({
      sql: `
        INSERT INTO peer_reviews
          (paper_id, reviewer_id, verdict, rubric_accuracy, rubric_clarity,
           feedback_markdown, is_anonymous, anon_alias)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        paperId,
        reviewerId,
        req.body.verdict,
        Number(req.body.rubric_accuracy),
        Number(req.body.rubric_clarity),
        req.body.feedback_markdown.trim(),
        isAnonymous ? 1 : 0,
        isAnonymous ? createAnonymousAlias() : null
      ]
    });

    const countResult = await transaction.execute({
      sql: `
        SELECT
          COALESCE(SUM(CASE WHEN verdict = 'positive' THEN 1 ELSE 0 END), 0)
            AS positive_count,
          COALESCE(SUM(CASE WHEN verdict = 'needs_revision' THEN 1 ELSE 0 END), 0)
            AS revision_count
        FROM peer_reviews
        WHERE paper_id = ?
      `,
      args: [paperId]
    });
    const peerCounts = countResult.rows[0];
    if (Number(peerCounts.revision_count) >= 2 ||
        Number(peerCounts.revision_count) > Number(peerCounts.positive_count)) {
      const statusUpdate = await transaction.execute({
        sql: "UPDATE papers SET review_status = 'needs_revision' WHERE id = ?",
        args: [paperId]
      });
      if (Number(statusUpdate.rowsAffected) === 1) {
        await recalculateUserStanding(db, Number(paper.author_id), transaction);
      }
    }

    await transaction.commit();
    return res.redirect(303, `/papers/${paperId}`);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    return next(error);
  }
}

// Accept revised text/files only from the private author while revision is requested.
async function revisePaper(req, res, next) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    return;
  }

  const uploadedBlobUrls = [];
  let transaction;
  try {
    const db = getDatabase(req);
    const paperResult = await db.execute({
      sql: 'SELECT * FROM papers WHERE id = ?',
      args: [paperId]
    });
    const paper = paperResult.rows[0];
    if (!paper) {
      return res.status(404).type('text').send('Paper not found.');
    }

    if (Number(req.session.user.id) !== Number(paper.author_id)) {
      return res.status(403).type('text').send('Only the original author may revise this paper.');
    }

    if (paper.review_status !== 'needs_revision') {
      return res.status(409).type('text').send('This paper is not currently awaiting a revision.');
    }

    const bodyMarkdown = typeof req.body.body_markdown === 'string'
      ? req.body.body_markdown.trim()
      : '';
    const imageFiles = getUploadedImages(req);

    if (bodyMarkdown === '' &&
        !hasUploadedFile(req, 'document_file') &&
        !hasUploadedFile(req, 'media_file') &&
        imageFiles.length === 0) {
      return res.status(400).type('text').send('Add revised text, a document, media, or photos.');
    }

    const document = await getUploadReference(
      req,
      'document_file',
      'docs',
      uploadedBlobUrls
    );
    const media = await getUploadReference(req, 'media_file', 'media', uploadedBlobUrls);
    const thumbnail = await getUploadReference(
      req,
      'thumbnail_file',
      'thumbnails',
      uploadedBlobUrls
    );
    const images = await uploadBlobFiles(imageFiles, 'paper-images', uploadedBlobUrls);
    const replacedBlobUrls = [];
    if (document.path && paper.file_path) {
      replacedBlobUrls.push(paper.file_path);
    }
    if (media.path && paper.media_path) {
      replacedBlobUrls.push(paper.media_path);
    }
    if (thumbnail.path && paper.thumbnail_path) {
      replacedBlobUrls.push(paper.thumbnail_path);
    }

    transaction = await db.transaction('write');
    const result = await transaction.execute({
      sql: `
        UPDATE papers
        SET body_markdown = COALESCE(?, body_markdown),
            file_path = COALESCE(?, file_path),
            file_type = COALESCE(?, file_type),
            media_path = COALESCE(?, media_path),
            media_type = COALESCE(?, media_type),
            thumbnail_path = COALESCE(?, thumbnail_path),
            review_status = 'pending_panel',
            panel_notes = NULL,
            revision_count = revision_count + 1
        WHERE id = ?
          AND author_id = ?
          AND review_status = 'needs_revision'
      `,
      args: [
        bodyMarkdown || null,
        document.path,
        document.type,
        media.path,
        media.type,
        thumbnail.path,
        paperId,
        req.session.user.id
      ]
    });

    if (Number(result.rowsAffected) !== 1) {
      await transaction.rollback();
      transaction = null;
      await discardUploadedBlobs(uploadedBlobUrls);
      return res.status(409).type('text').send('The paper changed before the revision could be saved.');
    }

    for (const image of images) {
      await transaction.execute({
        sql: `
          INSERT INTO attachments (uploader_id, paper_id, blob_url, content_type)
          VALUES (?, ?, ?, ?)
        `,
        args: [req.session.user.id, paperId, image.url, image.contentType]
      });
    }

    await transaction.commit();
    transaction = null;
    await Promise.all(replacedBlobUrls.map(removeStoredBlob));
    return res.redirect(303, `/papers/${paperId}`);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    await discardUploadedBlobs(uploadedBlobUrls);
    return next(error);
  }
}

// Post a top-level comment or a single-level reply on a paper's discussion board.
async function createPaperComment(req, res, next) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    return;
  }

  try {
    const db = getDatabase(req);
    await ensureCommentParentColumn(db);

    const paperResult = await db.execute({
      sql: 'SELECT id FROM papers WHERE id = ?',
      args: [paperId]
    });
    if (!paperResult.rows[0]) {
      return res.status(404).type('text').send('Paper not found.');
    }

    let parentCommentId = null;
    const rawParentId = req.body.parent_comment_id;
    if (rawParentId !== undefined && rawParentId !== null && String(rawParentId).trim() !== '') {
      const parsedParentId = Number(rawParentId);
      if (!Number.isSafeInteger(parsedParentId) || parsedParentId < 1) {
        return res.status(400).type('text').send('Parent comment ID must be a positive integer.');
      }

      const parentResult = await db.execute({
        sql: 'SELECT id, parent_comment_id FROM comments WHERE id = ? AND paper_id = ?',
        args: [parsedParentId, paperId]
      });
      const parentRow = parentResult.rows[0];
      if (!parentRow) {
        return res.status(404).type('text').send('Parent comment not found on this paper.');
      }
      // Keep threads two levels deep like YouTube by attaching replies to the root comment.
      parentCommentId = parentRow.parent_comment_id
        ? Number(parentRow.parent_comment_id)
        : Number(parentRow.id);
    }

    const isAnonymous = req.body.is_anonymous === true;
    await db.execute({
      sql: `
        INSERT INTO comments
          (author_id, paper_id, parent_comment_id, body_markdown, is_anonymous, anon_alias)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
      args: [
        req.session.user.id,
        paperId,
        parentCommentId,
        req.body.body_markdown.trim(),
        isAnonymous ? 1 : 0,
        isAnonymous ? createAnonymousAlias() : null
      ]
    });

    return res.redirect(303, `/papers/${paperId}#paper-discussion`);
  } catch (error) {
    return next(error);
  }
}

// Allow the comment author, the paper's original author, or an admin to delete a comment.
async function deletePaperComment(req, res, next) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    return;
  }
  const commentId = readCommentId(req, res);
  if (commentId === null) {
    return;
  }

  try {
    const db = getDatabase(req);
    await ensureCommentParentColumn(db);

    const recordResult = await db.execute({
      sql: `
        SELECT c.id, c.author_id AS comment_author_id, p.author_id AS paper_author_id
        FROM comments c
        JOIN papers p ON p.id = c.paper_id
        WHERE c.id = ? AND c.paper_id = ?
      `,
      args: [commentId, paperId]
    });
    const record = recordResult.rows[0];
    if (!record) {
      return res.status(404).type('text').send('Comment not found.');
    }

    const userId = Number(req.session.user.id);
    const isAdmin = Number(req.session.user.is_admin) === 1;
    const canDelete =
      userId === Number(record.comment_author_id) ||
      userId === Number(record.paper_author_id) ||
      isAdmin;

    if (!canDelete) {
      return res.status(403).type('text').send('You do not have permission to delete this comment.');
    }

    // Delete both the target comment and any nested replies explicitly.
    await db.execute({
      sql: 'DELETE FROM comments WHERE paper_id = ? AND (id = ? OR parent_comment_id = ?)',
      args: [paperId, commentId, commentId]
    });

    return res.redirect(303, `/papers/${paperId}#paper-discussion`);
  } catch (error) {
    return next(error);
  }
}

async function removeStoredAsset(assetPath) {
  if (!assetPath || typeof assetPath !== 'string') return;
  if (/^https:\/\//i.test(assetPath)) {
    try {
      await del(assetPath);
    } catch (_) {
      // Ignore missing remote blob errors so DB deletion still completes.
    }
    return;
  }

  const uploadsRoot = path.resolve(__dirname, '..', 'uploads');
  const resolvedFile = path.resolve(uploadsRoot, assetPath.replace(/^\/+/, ''));
  if (resolvedFile.startsWith(uploadsRoot + path.sep)) {
    try {
      await fs.unlink(resolvedFile);
    } catch (_) {
      // Ignore ENOENT if the file was already removed.
    }
  }
}

async function deletePaper(req, res, next) {
  const paperId = readPaperId(req, res);
  if (!paperId) return;

  const user = req.session && req.session.user;
  if (!user || !Number.isSafeInteger(user.id) || user.id < 1) {
    return res.redirect('/auth/login');
  }

  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.execute !== 'function') {
    return next(new Error('Database connection is unavailable.'));
  }

  try {
    const paperResult = await db.execute({
      sql: 'SELECT id, author_id, file_path, media_path, thumbnail_path FROM papers WHERE id = ?',
      args: [paperId]
    });
    const paper = paperResult.rows[0];
    if (!paper) {
      return res.status(404).type('text').send('Paper not found.');
    }

    const isOwner = Number(user.id) === Number(paper.author_id);
    const isAdmin = user.role === 'admin' || Number(user.is_admin) === 1;
    if (!isOwner && !isAdmin) {
      return res.status(403).type('text').send('Only the author or an admin can delete this reviewer.');
    }

    const attachmentResult = await db.execute({
      sql: 'SELECT blob_url FROM attachments WHERE paper_id = ?',
      args: [paperId]
    });

    const assetsToDelete = [
      paper.file_path,
      paper.media_path,
      paper.thumbnail_path,
      ...attachmentResult.rows.map((row) => row.blob_url)
    ].filter(Boolean);

    // Delete dependent child rows first in case foreign_keys pragma is off on the connection.
    await db.execute({ sql: 'DELETE FROM comments WHERE paper_id = ?', args: [paperId] });
    await db.execute({ sql: 'DELETE FROM peer_reviews WHERE paper_id = ?', args: [paperId] });
    await db.execute({ sql: 'DELETE FROM panel_evaluations WHERE paper_id = ?', args: [paperId] });
    await db.execute({ sql: 'DELETE FROM attachments WHERE paper_id = ?', args: [paperId] });
    await db.execute({ sql: 'DELETE FROM papers WHERE id = ?', args: [paperId] });

    await Promise.all(assetsToDelete.map(removeStoredAsset));

    return res.redirect('/');
  } catch (error) {
    return next(error);
  }
}

// Makes sure the comment query fetches all comments for the paper and builds an N-level tree instead of attaching replies only one level deep.
function buildCommentTree(flatComments, paperAuthorId, currentUser) {
  const byId = new Map();
  const roots = [];

  for (const row of flatComments) {
    byId.set(row.id, {
      ...row,
      is_paper_author: Boolean(paperAuthorId && row.author_id === paperAuthorId),
      can_delete: Boolean(
        currentUser &&
        (currentUser.id === row.author_id || currentUser.role === 'panel_member')
      ),
      replies: []
    });
  }

  for (const comment of byId.values()) {
    if (comment.parent_comment_id && byId.has(comment.parent_comment_id)) {
      byId.get(comment.parent_comment_id).replies.push(comment);
    } else {
      roots.push(comment);
    }
  }

  return roots;
}

// Expose request handlers and scoped cleanup so routes can remove files on validation failures.
module.exports = {
  showCompose,
  createPaper,
  showPaper,
  submitPeerReview,
  revisePaper,
  createPaperComment,
  deletePaperComment,
  deletePaper
};