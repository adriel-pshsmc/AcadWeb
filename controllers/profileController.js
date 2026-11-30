'use strict';

// Use the shared material labels and the panel's established organization tags.
const { MATERIAL_CATEGORIES } = require('../config/taxonomy');
const { calculateMakerPoints } = require('../utils/pointsEngine');
const PANEL_ORG_TAGS = Object.freeze([
  'MTP',
  'TrOPhy',
  'Jr. Team Bio',
  'DiscMath',
  'AstroPhy',
  'WebDev'
]);

// Resolve the shared asynchronous connection or let Express handle setup errors.
function getDatabase(req) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.execute !== 'function') {
    throw new Error('Scholar profiles require an @libsql/client connection.');
  }
  return db;
}

// Validate the route username before using it as a prepared lookup value.
function readUsername(req, res) {
  const username = req.params.username;
  if (typeof username !== 'string' || !/^[A-Za-z0-9_]{3,30}$/.test(username)) {
    res.status(400).type('text').send('Username must be 3–30 letters, numbers, or underscores.');
    return null;
  }
  return username;
}

// Parse only recognized panel affiliations from the stored comma-separated list.
function getPanelOrgTags(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return [];
  }

  return Array.from(new Set(value.split(',')
    .map((tag) => tag.trim())
    .filter((tag) => PANEL_ORG_TAGS.includes(tag))));
}

// Build a separate progress summary for either of the two title ladders.
function buildLadder(points, storedTitle, tiers) {
  const currentTier = tiers.filter((tier) => Number(tier.min_points) <= points).pop() || null;
  const nextTier = tiers.find((tier) => Number(tier.min_points) > points) || null;
  const currentFloor = currentTier ? Number(currentTier.min_points) : 0;
  const nextFloor = nextTier ? Number(nextTier.min_points) : null;
  const progressPercent = nextTier
    ? Math.max(0, Math.min(100, Math.round(
      ((points - currentFloor) / (nextFloor - currentFloor)) * 100
    )))
    : 100;

  return {
    points,
    currentTitle: storedTitle || (currentTier ? currentTier.title_name : null),
    currentTier,
    nextTier,
    pointsToNext: nextTier ? nextFloor - points : 0,
    progressPercent,
    tiers
  };
}

// Add human-readable category labels without including private author columns.
function addCategoryLabels(papers) {
  return papers.map((paper) => ({
    ...paper,
    categoryLabel: MATERIAL_CATEGORIES[paper.category]
      ? MATERIAL_CATEGORIES[paper.category].label
      : paper.category
  }));
}

// Assemble the public page and include revision drafts only for the profile owner.
async function renderProfile(req, res, db, profile, options) {
  const isOwner = Boolean(req.session && req.session.user &&
    Number(req.session.user.id) === Number(profile.id));
  const [catalogResult, academicResult, olympiadResult, makerContributionsResult] = await Promise.all([
    db.execute({
      sql: `
        SELECT track_type, min_points, title_name, perks_description, badge_motif
        FROM titles_catalog
        ORDER BY track_type ASC, min_points ASC
      `,
      args: []
    }),
    db.execute({
      sql: `
        SELECT id, title, abstract, track, category, discipline, review_status, created_at
        FROM papers
        WHERE author_id = ? AND track = 'academic' AND is_anonymous = 0
        ORDER BY created_at DESC, id DESC
      `,
      args: [profile.id]
    }),
    db.execute({
      sql: `
        SELECT id, title, abstract, track, category, discipline, review_status, created_at
        FROM papers
        WHERE author_id = ? AND track = 'olympiad' AND is_anonymous = 0
        ORDER BY created_at DESC, id DESC
      `,
      args: [profile.id]
    }),
    db.execute({
      sql: `
        SELECT category,
               COUNT(*) AS contribution_count,
               SUM(CASE WHEN review_status = 'qualified' THEN 1 ELSE 0 END)
                 AS accredited_count
        FROM papers
        WHERE author_id = ?
        GROUP BY category
      `,
      args: [profile.id]
    })
  ]);
  const titleCatalog = catalogResult.rows;
  const makerTiers = titleCatalog.filter((title) => title.track_type === 'maker');
  const proofreaderTiers = titleCatalog.filter((title) => title.track_type === 'proofreader');
  const academicPapers = addCategoryLabels(academicResult.rows);
  const olympiadPapers = addCategoryLabels(olympiadResult.rows);
  const makerPoints = calculateMakerPoints(makerContributionsResult.rows);
  const currentMakerTier = makerTiers
    .filter((tier) => Number(tier.min_points) <= makerPoints)
    .pop() || null;

  return res.render('profile', {
    profile,
    isOwner,
    panelOrgTags: getPanelOrgTags(profile.org_tags),
    academicPapers,
    olympiadPapers,
    makerLadder: buildLadder(
      makerPoints,
      currentMakerTier ? currentMakerTier.title_name : null,
      makerTiers
    ),
    proofreaderLadder: buildLadder(
      Number(profile.proofreader_points),
      profile.current_proofreader_title,
      proofreaderTiers
    ),
    bioErrors: options.bioErrors || [],
    bioUpdated: options.bioUpdated || false
  });
}

// Render a profile with public deposits and owner-specific edit controls.
async function showProfile(req, res, next) {
  const username = readUsername(req, res);
  if (username === null) {
    return;
  }

  try {
    const db = getDatabase(req);
    const result = await db.execute({
      sql: `
        SELECT id, username, display_name, batch_year, affiliation, org_tags, cv_bio,
               role, maker_points, proofreader_points, current_maker_title,
               current_proofreader_title
        FROM users
        WHERE username = ? COLLATE NOCASE
        LIMIT 1
      `,
      args: [username]
    });
    const profile = result.rows[0];
    if (!profile) {
      return res.status(404).type('text').send('Scholar profile not found.');
    }

    return await renderProfile(req, res, db, profile, {
      bioUpdated: req.query.bio === 'updated'
    });
  } catch (error) {
    return next(error);
  }
}

// Update the research bio only when the authenticated user owns this profile.
async function updateBio(req, res, next) {
  const username = readUsername(req, res);
  if (username === null) {
    return;
  }

  const user = req.session && req.session.user;
  if (!user || !Number.isSafeInteger(user.id) || user.id < 1) {
    return res.redirect('/auth/login');
  }

  try {
    const db = getDatabase(req);
    const profileResult = await db.execute({
      sql: `
        SELECT id, username, display_name, batch_year, affiliation, org_tags, cv_bio,
               role, maker_points, proofreader_points, current_maker_title,
               current_proofreader_title
        FROM users
        WHERE username = ? COLLATE NOCASE
        LIMIT 1
      `,
      args: [username]
    });
    const profile = profileResult.rows[0];
    if (!profile) {
      return res.status(404).type('text').send('Scholar profile not found.');
    } else if (Number(user.id) !== Number(profile.id)) {
      return res.status(403).type('text').send('Only the profile owner may edit this research bio.');
    }

    const errors = [];
    const body = req.body;
    let bio = '';
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      errors.push('A profile bio form is required.');
    } else if (typeof body.cv_bio !== 'string') {
      errors.push('Research bio must be text.');
    } else if (body.cv_bio.length > 5000) {
      errors.push('Research bio must be 5000 characters or fewer.');
    } else {
      bio = body.cv_bio.trim();
    }

    if (errors.length > 0) {
      res.status(400);
      return await renderProfile(req, res, db, profile, { bioErrors: errors });
    }

    const update = await db.execute({
      sql: 'UPDATE users SET cv_bio = ? WHERE id = ?',
      args: [bio || null, profile.id]
    });
    if (Number(update.rowsAffected) !== 1) {
      throw new Error(`Research bio update did not affect scholar ${profile.id}.`);
    }

    return res.redirect(303, `/scholar/${encodeURIComponent(profile.username)}?bio=updated`);
  } catch (error) {
    return next(error);
  }
}

// Export only route handlers; database and formatting helpers remain private.
module.exports = {
  showProfile,
  updateBio
};
