'use strict';

// Shared helpers provide anonymous aliases and safe paths for uploaded files.
const fs = require('node:fs');
const path = require('node:path');

// Keep persisted standing synchronized when peer consensus changes qualification.
const { recalculateUserStanding } = require('../utils/pointsEngine');
const { createAnonymousAlias } = require('../utils/anonymous');
const { sanitizePublicAuthor } = require('../utils/anonymizer');

// Keep all persisted upload paths relative to the single public uploads root.
const UPLOAD_ROOT = path.resolve(__dirname, '..', 'uploads');
const statementsByDatabase = new WeakMap();

// Prepare fixed SQL once per database connection; all request values remain bindings.
function prepareStatements(db) {
  return {
    insertPaper: db.prepare(`
      INSERT INTO papers
        (author_id, title, abstract, body_markdown, track, category, discipline,
         file_path, file_type, media_path, media_type, thumbnail_path,
         review_status, is_anonymous, anon_alias)
      VALUES
        (@authorId, @title, @abstract, @bodyMarkdown, @track, @category, @discipline,
         @filePath, @fileType, @mediaPath, @mediaType, @thumbnailPath,
         'pending_panel', @isAnonymous, @anonAlias)
    `),
    getPaper: db.prepare(`
      SELECT p.*,
             CASE WHEN p.is_anonymous = 1
               THEN COALESCE(p.anon_alias, 'Anonymous Scholar')
               ELSE author.display_name
             END AS public_author_name,
             CASE WHEN p.is_anonymous = 1 THEN NULL ELSE author.username END
               AS public_author_username
      FROM papers p
      JOIN users author ON author.id = p.author_id
      WHERE p.id = ?
    `),
    getPeerReviews: db.prepare(`
      SELECT review.id, review.verdict, review.rubric_accuracy,
             review.rubric_clarity, review.feedback_markdown,
             review.is_anonymous, review.anon_alias, review.created_at,
             CASE WHEN review.is_anonymous = 1
               THEN COALESCE(review.anon_alias, 'Anonymous Scholar')
               ELSE reviewer.display_name
             END AS public_reviewer_name
      FROM peer_reviews review
      JOIN users reviewer ON reviewer.id = review.reviewer_id
      WHERE review.paper_id = ?
      ORDER BY review.created_at DESC, review.id DESC
    `),
    getPeerReviewCounts: db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN verdict = 'positive' THEN 1 ELSE 0 END), 0)
          AS positive_count,
        COALESCE(SUM(CASE WHEN verdict = 'needs_revision' THEN 1 ELSE 0 END), 0)
          AS revision_count
      FROM peer_reviews
      WHERE paper_id = ?
    `),
    hasPeerReview: db.prepare(`
      SELECT 1 FROM peer_reviews WHERE paper_id = ? AND reviewer_id = ?
    `),
    insertPeerReview: db.prepare(`
      INSERT INTO peer_reviews
        (paper_id, reviewer_id, verdict, rubric_accuracy, rubric_clarity,
         feedback_markdown, is_anonymous, anon_alias)
      VALUES
        (@paperId, @reviewerId, @verdict, @accuracy, @clarity,
         @feedback, @isAnonymous, @anonAlias)
    `),
    requestPaperRevision: db.prepare(`
      UPDATE papers
      SET review_status = 'needs_revision'
      WHERE id = ?
    `),
    getPanelEvaluations: db.prepare(`
      SELECT evaluation.org_affiliation, evaluation.score_rigor,
             evaluation.score_clarity, evaluation.score_originality,
             evaluation.decision, evaluation.remarks, evaluation.evaluated_at,
             panelist.display_name AS panelist_name
      FROM panel_evaluations evaluation
      JOIN users panelist ON panelist.id = evaluation.panelist_id
      WHERE evaluation.paper_id = ?
      ORDER BY evaluation.evaluated_at DESC, evaluation.id DESC
    `),
    revisePaper: db.prepare(`
      UPDATE papers
      SET body_markdown = COALESCE(@bodyMarkdown, body_markdown),
          file_path = COALESCE(@filePath, file_path),
          file_type = COALESCE(@fileType, file_type),
          media_path = COALESCE(@mediaPath, media_path),
          media_type = COALESCE(@mediaType, media_type),
          thumbnail_path = COALESCE(@thumbnailPath, thumbnail_path),
          review_status = 'pending_panel',
          panel_notes = NULL,
          revision_count = revision_count + 1
      WHERE id = @paperId
        AND author_id = @authorId
        AND review_status = 'needs_revision'
    `)
  };
}

// Reuse prepared statements for the app's connection and any isolated test DBs.
function getStatements(db) {
  if (!statementsByDatabase.has(db)) {
    statementsByDatabase.set(db, prepareStatements(db));
  }
  return statementsByDatabase.get(db);
}

// Remove only files created by the current failed request and report cleanup errors.
function discardUploadedFiles(files) {
  if (!files) {
    return;
  }

  Object.values(files).forEach(function (fileList) {
    fileList.forEach(function (file) {
      try {
        fs.unlinkSync(file.path);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.error('Could not remove a rejected upload.', error);
        }
      }
    });
  });
}

// Remove a replaced file only when its resolved path remains inside uploads/.
function removeStoredFile(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.trim() === '') {
    return;
  }

  const absolutePath = path.resolve(UPLOAD_ROOT, relativePath);
  const pathFromRoot = path.relative(UPLOAD_ROOT, absolutePath);
  if (pathFromRoot.startsWith('..') || path.isAbsolute(pathFromRoot)) {
    console.error('Refused to remove a stored file outside the uploads directory.');
    return;
  }

  try {
    fs.unlinkSync(absolutePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Could not remove a replaced upload.', error);
    }
  }
}

// Read the shared SQLite connection supplied by app.js.
function getDatabase(req) {
  const db = req.app.locals.db;
  if (!db || typeof db.prepare !== 'function') {
    throw new Error('The papers router requires app.locals.db to be a better-sqlite3 connection.');
  }
  return db;
}

// Resolve and validate the paper id before preparing a paper-specific query.
function readPaperId(req, res) {
  const paperId = Number(req.params.id);
  if (!Number.isSafeInteger(paperId) || paperId < 1) {
    res.status(400).type('text').send('Paper ID must be a positive integer.');
    return null;
  }
  return paperId;
}

// Convert a Multer file into a stable relative path and retain its detected MIME type.
function getUploadReference(req, fieldName, directory) {
  const fileList = req.files && req.files[fieldName];
  if (!fileList || fileList.length === 0) {
    return { path: null, type: null };
  }

  return {
    path: `${directory}/${fileList[0].filename}`,
    type: fileList[0].mimetype
  };
}

// Build plain-text citation data using only public author attribution.
function buildCitations(paper) {
  const author = paper.public_author_name || 'Anonymous Scholar';
  const title = String(paper.title).replace(/[\r\n]/g, ' ').trim();
  const safeAuthor = String(author).replace(/[\r\n{}]/g, ' ').trim();
  const safeTitle = title.replace(/[{}]/g, '');
  const year = String(paper.created_at).slice(0, 4);

  return {
    bibtex: `@misc{paper-${paper.id},\n  author = {${safeAuthor}},\n  title = {${safeTitle}},\n  year = {${year}},\n  howpublished = {${paper.discipline} reviewer in ${paper.archive_name || '[ARCHIVE_NAME]'}}\n}`,
    apa: `${author} (${year}). ${title}. ${paper.archive_name || '[ARCHIVE_NAME]'}.`
  };
}

// Render the upload form with taxonomy and branding locals already provided by app.js.
function showCompose(req, res) {
  res.render('compose');
}

// Save the validated manuscript and file references as one pending-panel deposit.
function createPaper(req, res) {
  const db = getDatabase(req);
  const files = req.files || {};
  const document = getUploadReference(req, 'document_file', 'docs');
  const media = getUploadReference(req, 'media_file', 'media');
  const thumbnail = getUploadReference(req, 'thumbnail_file', 'thumbnails');
  const bodyMarkdown = typeof req.body.body_markdown === 'string'
    ? req.body.body_markdown.trim()
    : '';
  const hasContent = bodyMarkdown !== '' || document.path || media.path;

  if (!hasContent) {
    discardUploadedFiles(files);
    return res.status(400).type('text').send('Add manuscript text, a document, or media before submitting.');
  }

  const isAnonymous = req.body.is_anonymous === true;
  const authorId = req.session.user.id;

  try {
    const result = getStatements(db).insertPaper.run({
      authorId,
      title: req.body.title.trim(),
      abstract: req.body.abstract.trim(),
      bodyMarkdown,
      track: req.body.track,
      category: req.body.category,
      discipline: req.body.discipline,
      filePath: document.path,
      fileType: document.type,
      mediaPath: media.path,
      mediaType: media.type,
      thumbnailPath: thumbnail.path,
      isAnonymous: isAnonymous ? 1 : 0,
      anonAlias: isAnonymous ? createAnonymousAlias() : null
    });

    return res.redirect(303, `/papers/${result.lastInsertRowid}`);
  } catch (error) {
    discardUploadedFiles(files);
    console.error('Paper deposit could not be saved.', error);
    return res.status(500).type('text').send('The reviewer could not be saved. Please try again.');
  }
}

// Load the paper, masked community reviews, panel evaluations, and the current user's permissions.
function showPaper(req, res) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    return;
  }

  const db = getDatabase(req);
  const statements = getStatements(db);
  const paper = statements.getPaper.get(paperId);
  if (!paper) {
    return res.status(404).type('text').send('Paper not found.');
  }

  const user = req.session.user || null;
  const isAuthor = Boolean(user && user.id === paper.author_id);
  const peerCounts = statements.getPeerReviewCounts.get(paperId);
  const revisionRequestedByPeers = peerCounts.revision_count >= 2 ||
    peerCounts.revision_count > peerCounts.positive_count;
  const citations = buildCitations({
    ...paper,
    archive_name: res.locals.archiveName
  });
  // Keep the private author ID for the permission check above, not for the EJS locals.
  const publicPaper = sanitizePublicAuthor(paper);
  const peerReviews = statements.getPeerReviews.all(paperId)
    .map(sanitizePublicAuthor);

  return res.render('paper-detail', {
    paper: publicPaper,
    peerReviews,
    panelEvaluations: statements.getPanelEvaluations.all(paperId),
    peerCounts,
    citations,
    isAuthor,
    canReview: Boolean(user && !isAuthor),
    hasReviewed: Boolean(user && statements.hasPeerReview.get(paperId, user.id)),
    canRevise: Boolean(isAuthor && paper.review_status === 'needs_revision'),
    revisionRequestedByPeers
  });
}

// Save one review per scholar and apply the peer-consensus revision rule atomically.
function submitPeerReview(req, res) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    return;
  }

  const db = getDatabase(req);
  const statements = getStatements(db);
  const paper = statements.getPaper.get(paperId);
  if (!paper) {
    return res.status(404).type('text').send('Paper not found.');
  }

  const reviewerId = req.session.user.id;
  if (reviewerId === paper.author_id) {
    return res.status(403).type('text').send('Authors cannot peer-review their own paper.');
  }

  const isAnonymous = req.body.is_anonymous === true;
  try {
    const result = db.transaction(() => {
      if (statements.hasPeerReview.get(paperId, reviewerId)) {
        return { alreadyReviewed: true };
      }

      statements.insertPeerReview.run({
        paperId,
        reviewerId,
        verdict: req.body.verdict,
        accuracy: Number(req.body.rubric_accuracy),
        clarity: Number(req.body.rubric_clarity),
        feedback: req.body.feedback_markdown.trim(),
        isAnonymous: isAnonymous ? 1 : 0,
        anonAlias: isAnonymous ? createAnonymousAlias() : null
      });

      const peerCounts = statements.getPeerReviewCounts.get(paperId);
      if (peerCounts.revision_count >= 2 ||
          peerCounts.revision_count > peerCounts.positive_count) {
        const statusUpdate = statements.requestPaperRevision.run(paperId);
        if (statusUpdate.changes === 1) {
          // Recompute from qualified papers so a revision-requested paper stops earning maker points.
          recalculateUserStanding(db, paper.author_id);
        }
      }

      return { alreadyReviewed: false };
    })();

    if (result.alreadyReviewed) {
      return res.status(409).type('text').send('You have already submitted a peer review for this paper.');
    }
    return res.redirect(303, `/papers/${paperId}`);
  } catch (error) {
    console.error('Peer review could not be saved.', error);
    return res.status(500).type('text').send('The peer review could not be saved. Please try again.');
  }
}

// Accept revised text/files only from the private author and only while revision is requested.
function revisePaper(req, res) {
  const paperId = readPaperId(req, res);
  if (paperId === null) {
    discardUploadedFiles(req.files);
    return;
  }

  const db = getDatabase(req);
  const statements = getStatements(db);
  const paper = statements.getPaper.get(paperId);
  if (!paper) {
    discardUploadedFiles(req.files);
    return res.status(404).type('text').send('Paper not found.');
  }

  if (req.session.user.id !== paper.author_id) {
    discardUploadedFiles(req.files);
    return res.status(403).type('text').send('Only the original author may revise this paper.');
  }

  if (paper.review_status !== 'needs_revision') {
    discardUploadedFiles(req.files);
    return res.status(409).type('text').send('This paper is not currently awaiting a revision.');
  }

  const document = getUploadReference(req, 'document_file', 'docs');
  const media = getUploadReference(req, 'media_file', 'media');
  const thumbnail = getUploadReference(req, 'thumbnail_file', 'thumbnails');
  const bodyMarkdown = typeof req.body.body_markdown === 'string'
    ? req.body.body_markdown.trim()
    : '';

  if (bodyMarkdown === '' && !document.path && !media.path) {
    discardUploadedFiles(req.files);
    return res.status(400).type('text').send('Add revised manuscript text, a document, or media.');
  }

  const replacementPaths = [];
  if (document.path && paper.file_path) {
    replacementPaths.push(paper.file_path);
  }
  if (media.path && paper.media_path) {
    replacementPaths.push(paper.media_path);
  }
  if (thumbnail.path && paper.thumbnail_path) {
    replacementPaths.push(paper.thumbnail_path);
  }

  try {
    const result = statements.revisePaper.run({
      paperId,
      authorId: req.session.user.id,
      bodyMarkdown: bodyMarkdown || null,
      filePath: document.path,
      fileType: document.type,
      mediaPath: media.path,
      mediaType: media.type,
      thumbnailPath: thumbnail.path
    });

    if (result.changes !== 1) {
      discardUploadedFiles(req.files);
      return res.status(409).type('text').send('The paper changed before the revision could be saved.');
    }

    replacementPaths.forEach(removeStoredFile);
    return res.redirect(303, `/papers/${paperId}`);
  } catch (error) {
    discardUploadedFiles(req.files);
    console.error('Paper revision could not be saved.', error);
    return res.status(500).type('text').send('The revision could not be saved. Please try again.');
  }
}

// Expose request handlers and scoped cleanup so routes can remove files on validation failures.
module.exports = {
  showCompose,
  createPaper,
  showPaper,
  submitPeerReview,
  revisePaper,
  discardUploadedFiles
};
