'use strict';

// Keep maker weights canonical and apply the separate proofreader award per verified review.
const { MATERIAL_CATEGORIES } = require('../config/taxonomy');
const PROOFREADER_POINTS_PER_REVIEW = 2;
const statementsByDatabase = new WeakMap();

// Prepare standing queries once for each SQLite connection and bind all user IDs.
function prepareStatements(db) {
  return {
    userExists: db.prepare('SELECT id FROM users WHERE id = ?'),
    qualifiedPaperCategories: db.prepare(`
      SELECT category, COUNT(*) AS contribution_count
      FROM papers
      WHERE author_id = ? AND review_status = 'qualified'
      GROUP BY category
    `),
    verifiedHelpfulReviews: db.prepare(`
      SELECT COUNT(*) AS review_count
      FROM peer_reviews
      WHERE reviewer_id = ? AND is_helpful_verified = 1
    `),
    titleAtStanding: db.prepare(`
      SELECT title_name
      FROM titles_catalog
      WHERE track_type = ? AND min_points <= ?
      ORDER BY min_points DESC
      LIMIT 1
    `),
    updateStanding: db.prepare(`
      UPDATE users
      SET maker_points = @makerPoints,
          proofreader_points = @proofreaderPoints,
          current_maker_title = @makerTitle,
          current_proofreader_title = @proofreaderTitle
      WHERE id = @userId
    `)
  };
}

// Reuse prepared queries without sharing statements between different databases.
function getStatements(db) {
  if (!statementsByDatabase.has(db)) {
    statementsByDatabase.set(db, prepareStatements(db));
  }
  return statementsByDatabase.get(db);
}

// Recompute both ladders from their source records so repeated calls cannot double-award points.
function recalculateUserStanding(db, userId) {
  if (!db || typeof db.prepare !== 'function' || typeof db.transaction !== 'function') {
    throw new TypeError('A better-sqlite3 database connection is required.');
  } else if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new TypeError('userId must be a positive safe integer.');
  }

  const statements = getStatements(db);
  const recalculate = db.transaction(() => {
    if (!statements.userExists.get(userId)) {
      throw new RangeError(`Cannot recalculate standing for missing user ${userId}.`);
    }

    let makerPoints = 0;
    const qualifiedPapers = statements.qualifiedPaperCategories.all(userId);
    for (const contribution of qualifiedPapers) {
      if (!Object.prototype.hasOwnProperty.call(MATERIAL_CATEGORIES, contribution.category)) {
        throw new Error(`Unknown qualified paper category: ${contribution.category}`);
      }

      makerPoints += MATERIAL_CATEGORIES[contribution.category].points *
        contribution.contribution_count;
    }

    const helpfulReviewCount = statements.verifiedHelpfulReviews.get(userId).review_count;
    const proofreaderPoints = helpfulReviewCount * PROOFREADER_POINTS_PER_REVIEW;
    const makerTitle = statements.titleAtStanding.get('maker', makerPoints);
    const proofreaderTitle = statements.titleAtStanding.get('proofreader', proofreaderPoints);

    statements.updateStanding.run({
      userId,
      makerPoints,
      proofreaderPoints,
      makerTitle: makerTitle ? makerTitle.title_name : null,
      proofreaderTitle: proofreaderTitle ? proofreaderTitle.title_name : null
    });

    return {
      userId,
      makerPoints,
      proofreaderPoints,
      currentMakerTitle: makerTitle ? makerTitle.title_name : null,
      currentProofreaderTitle: proofreaderTitle ? proofreaderTitle.title_name : null
    };
  });

  return recalculate();
}

// Export the idempotent recalculation entry point for qualification/review workflows.
module.exports = {
  recalculateUserStanding
};
