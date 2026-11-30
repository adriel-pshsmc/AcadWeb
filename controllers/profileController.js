'use strict';

// Use the shared material labels and the panel's established organization tags.
const { MATERIAL_CATEGORIES } = require('../config/taxonomy');
const statementsByDatabase = new WeakMap();
const PANEL_ORG_TAGS = Object.freeze([
  'MTP',
  'TrOPhy',
  'Jr. Team Bio',
  'DiscMath',
  'AstroPhy',
  'WebDev'
]);

// Prepare profile, publication, draft, title, and bio statements per connection.
function prepareStatements(db) {
  return {
    getProfile: db.prepare(`
      SELECT id, username, display_name, batch_year, affiliation, org_tags, cv_bio,
             role, maker_points, proofreader_points, current_maker_title,
             current_proofreader_title
      FROM users
      WHERE username = ? COLLATE NOCASE
      LIMIT 1
    `),
    getQualifiedPapers: db.prepare(`
      SELECT id, title, abstract, track, category, discipline, created_at
      FROM papers
      WHERE author_id = ?
        AND track = ?
        AND review_status = 'qualified'
        AND is_anonymous = 0
      ORDER BY created_at DESC, id DESC
    `),
    getRevisionDrafts: db.prepare(`
      SELECT id, title, abstract, track, category, discipline, created_at
      FROM papers
      WHERE author_id = ?
        AND review_status = 'needs_revision'
        AND is_anonymous = 0
      ORDER BY created_at DESC, id DESC
    `),
    getTitleCatalog: db.prepare(`
      SELECT track_type, min_points, title_name, perks_description, badge_motif
      FROM titles_catalog
      ORDER BY track_type ASC, min_points ASC
    `),
    updateBio: db.prepare(`
      UPDATE users
      SET cv_bio = @bio
      WHERE id = @userId
    `)
  };
}

// Reuse prepared statements only with the database connection that created them.
function getStatements(db) {
  if (!statementsByDatabase.has(db)) {
    statementsByDatabase.set(db, prepareStatements(db));
  }
  return statementsByDatabase.get(db);
}

// Resolve the shared database and report incomplete setup explicitly.
function getDatabase(req, res) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.prepare !== 'function') {
    console.error('Scholar profile route has no configured SQLite database connection.');
    res.status(500).type('text').send('Scholar profiles are temporarily unavailable.');
    return null;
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
  const currentTier = tiers.filter((tier) => tier.min_points <= points).pop() || null;
  const nextTier = tiers.find((tier) => tier.min_points > points) || null;
  const currentFloor = currentTier ? currentTier.min_points : 0;
  const progressPercent = nextTier
    ? Math.max(0, Math.min(100, Math.round(
      ((points - currentFloor) / (nextTier.min_points - currentFloor)) * 100
    )))
    : 100;

  return {
    points,
    currentTitle: storedTitle || (currentTier ? currentTier.title_name : null),
    currentTier,
    nextTier,
    pointsToNext: nextTier ? nextTier.min_points - points : 0,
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
function renderProfile(req, res, db, profile, options) {
  const statements = getStatements(db);
  const isOwner = Boolean(req.session && req.session.user &&
    req.session.user.id === profile.id);
  const titleCatalog = statements.getTitleCatalog.all();
  const makerTiers = titleCatalog
    .filter((title) => title.track_type === 'maker');
  const proofreaderTiers = titleCatalog
    .filter((title) => title.track_type === 'proofreader');
  const qualifiedAcademicPapers = addCategoryLabels(
    statements.getQualifiedPapers.all(profile.id, 'academic')
  );
  const qualifiedOlympiadPapers = addCategoryLabels(
    statements.getQualifiedPapers.all(profile.id, 'olympiad')
  );
  const privateRevisionDrafts = isOwner
    ? addCategoryLabels(statements.getRevisionDrafts.all(profile.id))
    : [];

  return res.render('profile', {
    profile,
    isOwner,
    panelOrgTags: getPanelOrgTags(profile.org_tags),
    qualifiedAcademicPapers,
    qualifiedOlympiadPapers,
    privateRevisionDrafts,
    makerLadder: buildLadder(
      profile.maker_points,
      profile.current_maker_title,
      makerTiers
    ),
    proofreaderLadder: buildLadder(
      profile.proofreader_points,
      profile.current_proofreader_title,
      proofreaderTiers
    ),
    bioErrors: options.bioErrors || [],
    bioUpdated: options.bioUpdated || false
  });
}

// Render a profile with public qualifications and owner-specific edit controls.
function showProfile(req, res) {
  const username = readUsername(req, res);
  if (username === null) {
    return;
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const profile = getStatements(db).getProfile.get(username);
    if (!profile) {
      return res.status(404).type('text').send('Scholar profile not found.');
    }

    return renderProfile(req, res, db, profile, {
      bioUpdated: req.query.bio === 'updated'
    });
  } catch (error) {
    console.error('Scholar profile could not be loaded.', error);
    return res.status(500).type('text').send('The scholar profile could not be loaded.');
  }
}

// Update the research bio only when the authenticated user owns this profile.
function updateBio(req, res) {
  const username = readUsername(req, res);
  if (username === null) {
    return;
  }

  const user = req.session && req.session.user;
  if (!user || !Number.isSafeInteger(user.id) || user.id < 1) {
    return res.redirect('/auth/login');
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const statements = getStatements(db);
    const profile = statements.getProfile.get(username);
    if (!profile) {
      return res.status(404).type('text').send('Scholar profile not found.');
    } else if (user.id !== profile.id) {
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
      return renderProfile(req, res, db, profile, { bioErrors: errors });
    }

    const update = statements.updateBio.run({
      userId: profile.id,
      bio: bio || null
    });
    if (update.changes !== 1) {
      console.error(`Research bio update did not affect scholar ${profile.id}.`);
      return res.status(500).type('text').send('The research bio could not be saved.');
    }

    return res.redirect(303, `/scholar/${encodeURIComponent(profile.username)}?bio=updated`);
  } catch (error) {
    console.error('Scholar research bio could not be updated.', error);
    return res.status(500).type('text').send('The research bio could not be saved.');
  }
}

// Export only route handlers; database and formatting helpers remain private.
module.exports = {
  showProfile,
  updateBio
};
