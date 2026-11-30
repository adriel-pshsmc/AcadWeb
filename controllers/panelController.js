'use strict';

// Import the standing engine so qualification and point totals commit together.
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
const statementsByDatabase = new WeakMap();

// Prepare docket, consensus, evaluation, and role queries once per database.
function prepareStatements(db) {
  return {
    getPanelMember: db.prepare(`
      SELECT id, display_name, role, org_tags
      FROM users
      WHERE id = ?
    `),
    getPendingPapers: db.prepare(`
      SELECT p.id, p.title, p.abstract, p.track, p.category, p.discipline,
             p.created_at,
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
      WHERE p.review_status = 'pending_panel'
      ORDER BY p.created_at ASC, p.id ASC
    `),
    getPaperForEvaluation: db.prepare(`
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
    `),
    upsertEvaluation: db.prepare(`
      INSERT INTO panel_evaluations
        (paper_id, panelist_id, org_affiliation, score_rigor, score_clarity,
         score_originality, decision, remarks)
      VALUES
        (@paperId, @panelistId, @orgAffiliation, @scoreRigor, @scoreClarity,
         @scoreOriginality, @decision, @remarks)
      ON CONFLICT (paper_id, panelist_id) DO UPDATE SET
        org_affiliation = excluded.org_affiliation,
        score_rigor = excluded.score_rigor,
        score_clarity = excluded.score_clarity,
        score_originality = excluded.score_originality,
        decision = excluded.decision,
        remarks = excluded.remarks,
        evaluated_at = CURRENT_TIMESTAMP
    `),
    updatePaperStatus: db.prepare(`
      UPDATE papers
      SET review_status = @reviewStatus,
          panel_notes = @remarks
      WHERE id = @paperId AND review_status = 'pending_panel'
    `)
  };
}

// Cache prepared statements per connection, including isolated test databases.
function getStatements(db) {
  if (!statementsByDatabase.has(db)) {
    statementsByDatabase.set(db, prepareStatements(db));
  }
  return statementsByDatabase.get(db);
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

// Return the Express application's shared SQLite connection or report setup errors.
function getDatabase(req, res) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.prepare !== 'function') {
    console.error('Panel route has no configured SQLite database connection.');
    res.status(500).type('text').send('The panel docket is temporarily unavailable.');
    return null;
  }
  return db;
}

// Check the session's exact role and the persisted role before exposing committee data.
function requirePanelMember(req, res, next) {
  const sessionUser = req.session && req.session.user;
  if (!sessionUser || sessionUser.role !== 'panel_member' ||
      !Number.isSafeInteger(sessionUser.id) || sessionUser.id < 1) {
    return res.status(403).type('text').send('Panel committee access is required.');
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const member = getStatements(db).getPanelMember.get(sessionUser.id);
    if (!member || member.role !== 'panel_member') {
      return res.status(403).type('text').send('Panel committee access is required.');
    }

    req.panelMember = {
      id: member.id,
      displayName: member.display_name,
      orgTags: getAllowedOrgTags(member.org_tags)
    };
    return next();
  } catch (error) {
    console.error('Panel committee access could not be verified.', error);
    return res.status(500).type('text').send('Panel access could not be verified.');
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

// Load pending papers with privacy-masked authors and live community consensus.
function showDocket(req, res) {
  const member = getControllerPanelMember(req, res);
  if (!member) {
    return;
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const papers = getStatements(db).getPendingPapers.all(member.id);
    const updated = req.query.updated === '1';
    return res.render('panel-docket', {
      panelMember: member,
      panelOrgTags: PANEL_ORG_TAGS,
      papers,
      evaluationSaved: updated
    });
  } catch (error) {
    console.error('Panel docket could not be loaded.', error);
    return res.status(500).type('text').send('The panel docket could not be loaded.');
  }
}

// Save the committee's rubric and apply qualification only when both governance gates pass.
function submitEvaluation(req, res) {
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

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.org_affiliation !== 'string') {
    return res.status(400).type('text').send('A valid panel-evaluation form is required.');
  }

  const scoreRigor = Number(body.score_rigor);
  const scoreClarity = Number(body.score_clarity);
  const scoreOriginality = Number(body.score_originality);
  // Average validated rubric scores against the minimum threshold before qualification.
  const scoreAverage = (scoreRigor + scoreClarity + scoreOriginality) / 3;
  const orgAffiliation = body.org_affiliation.trim();
  const remarks = typeof body.remarks === 'string' ? body.remarks.trim() : '';

  try {
    const submit = db.transaction(() => {
      const statements = getStatements(db);
      const currentMember = statements.getPanelMember.get(member.id);
      if (!currentMember || currentMember.role !== 'panel_member') {
        return { kind: 'forbidden' };
      }

      const currentOrgTags = getAllowedOrgTags(currentMember.org_tags);
      if (!PANEL_ORG_TAGS.includes(orgAffiliation) ||
          !currentOrgTags.includes(orgAffiliation)) {
        return { kind: 'invalid-affiliation' };
      }

      const paper = statements.getPaperForEvaluation.get(paperId);
      if (!paper) {
        return { kind: 'not-found' };
      } else if (paper.review_status !== 'pending_panel') {
        return { kind: 'not-pending' };
      }

      const hasPositiveConsensus = paper.positive_count > 0 &&
        paper.positive_count > paper.revision_count &&
        paper.revision_count < 2;
      if (body.decision === 'qualified' && scoreAverage < 4) {
        return { kind: 'rubric-threshold' };
      } else if (body.decision === 'qualified' && !hasPositiveConsensus) {
        return { kind: 'peer-consensus' };
      }

      const reviewStatus = body.decision === 'qualified' ? 'qualified' : 'needs_revision';
      const update = statements.updatePaperStatus.run({
        reviewStatus,
        remarks,
        paperId
      });
      if (update.changes !== 1) {
        throw new Error(`Paper ${paperId} left the pending-panel state during evaluation.`);
      }

      statements.upsertEvaluation.run({
        paperId,
        panelistId: member.id,
        orgAffiliation,
        scoreRigor,
        scoreClarity,
        scoreOriginality,
        decision: body.decision,
        remarks
      });

      recalculateUserStanding(db, paper.author_id);
      return { kind: 'saved' };
    });

    const result = submit();
    if (result.kind === 'forbidden') {
      return res.status(403).type('text').send('Panel committee access is required.');
    } else if (result.kind === 'invalid-affiliation') {
      return res.status(403).type('text').send('Choose an organization tag assigned to your panel profile.');
    } else if (result.kind === 'not-found') {
      return res.status(404).type('text').send('Paper not found.');
    } else if (result.kind === 'not-pending') {
      return res.status(409).type('text').send('This paper is no longer awaiting panel review.');
    } else if (result.kind === 'rubric-threshold') {
      return res.status(422).type('text').send('A qualified decision requires an average rubric score of at least 4.0/5.');
    } else if (result.kind === 'peer-consensus') {
      return res.status(409).type('text').send('A qualified decision requires at least one positive peer review, more positive than revision-requesting reviews, and fewer than two revision requests.');
    }

    return res.redirect(303, '/panel?updated=1');
  } catch (error) {
    console.error('Panel evaluation could not be saved.', error);
    return res.status(500).type('text').send('The panel evaluation could not be saved. Please try again.');
  }
}

// Export route middleware and handlers for the panel router and focused tests.
module.exports = {
  requirePanelMember,
  showDocket,
  submitEvaluation,
  PANEL_ORG_TAGS
};
