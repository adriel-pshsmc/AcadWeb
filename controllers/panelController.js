'use strict';

// Import the async standing engine so accreditation and point totals commit together.
const { recalculateUserStanding } = require('../utils/pointsEngine');

// Only affiliations approved for the committee desk may be used on evaluations.
const PANEL_ORG_TAGS = Object.freeze([
  'MTP',
  'TrOPhy',
  'Jr. Team Bio',
  'DiscMath',
  'AstroPhy',
  'WebDev'
]);

// Resolve the shared asynchronous database connection.
function getDatabase(req) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.execute !== 'function') {
    throw new Error('Panel routes require an @libsql/client connection.');
  }
  return db;
}

// Resolve only tags granted to this committee member and supported by the docket.
function getAllowedOrgTags(orgTags) {
  if (typeof orgTags !== 'string' || orgTags.trim() === '') {
    return [];
  }

  return Array.from(new Set(orgTags.split(',')
    .map((tag) => tag.trim())
    .filter((tag) => PANEL_ORG_TAGS.includes(tag))));
}

// Check the session's exact role and the persisted role before exposing committee data.
async function requirePanelMember(req, res, next) {
  const sessionUser = req.session && req.session.user;
  if (!sessionUser || sessionUser.role !== 'panel_member' ||
      !Number.isSafeInteger(sessionUser.id) || sessionUser.id < 1) {
    return res.status(403).type('text').send('Panel committee access is required.');
  }

  try {
    const db = getDatabase(req);
    const result = await db.execute({
      sql: 'SELECT id, display_name, role, org_tags FROM users WHERE id = ?',
      args: [sessionUser.id]
    });
    const member = result.rows[0];
    if (!member || member.role !== 'panel_member') {
      return res.status(403).type('text').send('Panel committee access is required.');
    }

    req.panelMember = {
      id: Number(member.id),
      displayName: member.display_name,
      orgTags: getAllowedOrgTags(member.org_tags)
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

// Controller handlers also require the route middleware's verified panel identity.
function getControllerPanelMember(req, res) {
  const sessionUser = req.session && req.session.user;
  const member = req.panelMember;

  if (!sessionUser || sessionUser.role !== 'panel_member' ||
      !member || member.id !== sessionUser.id) {
    res.status(403).type('text').send('Panel committee access is required.');
    return null;
  }
  return member;
}

// Load published, unaccredited papers with privacy-masked authors and live consensus.
async function showDocket(req, res, next) {
  const member = getControllerPanelMember(req, res);
  if (!member) {
    return;
  }

  try {
    const db = getDatabase(req);
    const result = await db.execute({
      sql: `
        SELECT p.id, p.title, p.abstract, p.track, p.category, p.discipline,
               p.created_at, p.review_status,
               CASE WHEN p.is_anonymous = 1
                 THEN COALESCE(p.anon_alias, 'Anonymous Scholar')
                 ELSE author.display_name
               END AS public_author_name,
               COALESCE(consensus.positive_count, 0) AS positive_count,
               COALESCE(consensus.revision_count, 0) AS revision_count,
               COALESCE(evaluation_counts.evaluation_count, 0) AS evaluation_count,
               mine.score_rigor AS my_score_rigor,
               mine.score_clarity AS my_score_clarity,
               mine.score_originality AS my_score_originality,
               mine.decision AS my_decision,
               mine.org_affiliation AS my_org_affiliation,
               mine.remarks AS my_remarks
        FROM papers p
        JOIN users author ON author.id = p.author_id
        LEFT JOIN (
          SELECT paper_id,
                 SUM(CASE WHEN verdict = 'positive' THEN 1 ELSE 0 END) AS positive_count,
                 SUM(CASE WHEN verdict = 'needs_revision' THEN 1 ELSE 0 END) AS revision_count
          FROM peer_reviews
          GROUP BY paper_id
        ) consensus ON consensus.paper_id = p.id
        LEFT JOIN (
          SELECT paper_id, COUNT(*) AS evaluation_count
          FROM panel_evaluations
          GROUP BY paper_id
        ) evaluation_counts ON evaluation_counts.paper_id = p.id
        LEFT JOIN panel_evaluations mine
          ON mine.paper_id = p.id AND mine.panelist_id = ?
        WHERE p.review_status != 'qualified'
        ORDER BY p.created_at ASC, p.id ASC
      `,
      args: [member.id]
    });
    return res.render('panel-docket', {
      panelMember: member,
      panelOrgTags: PANEL_ORG_TAGS,
      papers: result.rows,
      evaluationSaved: req.query.updated === '1'
    });
  } catch (error) {
    return next(error);
  }
}

// Award an optional accreditation seal only when both quality checks pass.
async function submitAccreditation(req, res, next) {
  const member = getControllerPanelMember(req, res);
  if (!member) {
    return;
  }

  const paperIdText = req.params.id;
  if (typeof paperIdText !== 'string' || !/^[1-9]\d*$/.test(paperIdText)) {
    return res.status(400).type('text').send('Paper ID must be a positive integer.');
  }

  const paperId = Number(paperIdText);
  if (!Number.isSafeInteger(paperId)) {
    return res.status(400).type('text').send('Paper ID must be a positive safe integer.');
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.org_affiliation !== 'string') {
    return res.status(400).type('text').send('A valid panel-evaluation form is required.');
  }

  const scoreRigor = Number(body.score_rigor);
  const scoreClarity = Number(body.score_clarity);
  const scoreOriginality = Number(body.score_originality);
  // Average validated rubric scores against the minimum threshold before accreditation.
  const scoreAverage = (scoreRigor + scoreClarity + scoreOriginality) / 3;
  const orgAffiliation = body.org_affiliation.trim();
  const remarks = typeof body.remarks === 'string' ? body.remarks.trim() : '';

  let transaction;
  try {
    const db = getDatabase(req);
    transaction = await db.transaction('write');

    const memberResult = await transaction.execute({
      sql: 'SELECT id, role, org_tags FROM users WHERE id = ?',
      args: [member.id]
    });
    const currentMember = memberResult.rows[0];
    if (!currentMember || currentMember.role !== 'panel_member') {
      await transaction.rollback();
      return res.status(403).type('text').send('Panel committee access is required.');
    }

    const currentOrgTags = getAllowedOrgTags(currentMember.org_tags);
    if (!PANEL_ORG_TAGS.includes(orgAffiliation) ||
        !currentOrgTags.includes(orgAffiliation)) {
      await transaction.rollback();
      return res.status(403).type('text').send('Choose an organization tag assigned to your panel profile.');
    }

    const paperResult = await transaction.execute({
      sql: `
        SELECT p.id, p.author_id, p.review_status,
               COALESCE(consensus.positive_count, 0) AS positive_count,
               COALESCE(consensus.revision_count, 0) AS revision_count
        FROM papers p
        LEFT JOIN (
          SELECT paper_id,
                 SUM(CASE WHEN verdict = 'positive' THEN 1 ELSE 0 END) AS positive_count,
                 SUM(CASE WHEN verdict = 'needs_revision' THEN 1 ELSE 0 END) AS revision_count
          FROM peer_reviews
          GROUP BY paper_id
        ) consensus ON consensus.paper_id = p.id
        WHERE p.id = ?
      `,
      args: [paperId]
    });
    const paper = paperResult.rows[0];
    if (!paper) {
      await transaction.rollback();
      return res.status(404).type('text').send('Paper not found.');
    } else if (!['pending_panel', 'needs_revision'].includes(paper.review_status)) {
      await transaction.rollback();
      return res.status(409).type('text').send('This paper is no longer available for optional accreditation.');
    }

    const hasPositiveConsensus = Number(paper.positive_count) > 0 &&
      Number(paper.positive_count) > Number(paper.revision_count) &&
      Number(paper.revision_count) < 2;
    if (body.decision === 'qualified' && scoreAverage < 4) {
      await transaction.rollback();
      return res.status(422).type('text').send('Accreditation requires an average rubric score of at least 4.0/5.');
    } else if (body.decision === 'qualified' && !hasPositiveConsensus) {
      await transaction.rollback();
      return res.status(409).type('text').send('Accreditation requires at least one positive peer review, more positive than revision-requesting reviews, and fewer than two revision requests.');
    }

    const accreditationStatus = body.decision === 'qualified' ? 'qualified' : 'needs_revision';
    const update = await transaction.execute({
      sql: `
        UPDATE papers
        SET review_status = ?,
            panel_notes = ?
        WHERE id = ? AND review_status IN ('pending_panel', 'needs_revision')
      `,
      args: [accreditationStatus, remarks, paperId]
    });
    if (Number(update.rowsAffected) !== 1) {
      throw new Error(`Paper ${paperId} left the unaccredited state during evaluation.`);
    }

    await transaction.execute({
      sql: `
        INSERT INTO panel_evaluations
          (paper_id, panelist_id, org_affiliation, score_rigor, score_clarity,
           score_originality, decision, remarks)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (paper_id, panelist_id) DO UPDATE SET
          org_affiliation = excluded.org_affiliation,
          score_rigor = excluded.score_rigor,
          score_clarity = excluded.score_clarity,
          score_originality = excluded.score_originality,
          decision = excluded.decision,
          remarks = excluded.remarks,
          evaluated_at = CURRENT_TIMESTAMP
      `,
      args: [
        paperId,
        member.id,
        orgAffiliation,
        scoreRigor,
        scoreClarity,
        scoreOriginality,
        body.decision,
        remarks
      ]
    });

    await recalculateUserStanding(db, Number(paper.author_id), transaction);
    await transaction.commit();
    return res.redirect(303, '/panel?updated=1');
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    return next(error);
  }
}

// Export route middleware and handlers for the panel router and focused tests.
module.exports = {
  requirePanelMember,
  showDocket,
  submitAccreditation,
  submitEvaluation: submitAccreditation,
  PANEL_ORG_TAGS
};
