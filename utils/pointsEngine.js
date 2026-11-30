'use strict';

// Keep maker weights canonical and apply the separate proofreader award per verified review.
const { MATERIAL_CATEGORIES } = require('../config/taxonomy');
const PROOFREADER_POINTS_PER_REVIEW = 2;

function calculateMakerPoints(contributions) {
  if (!Array.isArray(contributions)) {
    throw new TypeError('Paper contribution rows must be an array.');
  }

  let makerPoints = 0;
  for (const contribution of contributions) {
    const category = String(contribution.category);
    if (!Object.prototype.hasOwnProperty.call(MATERIAL_CATEGORIES, category)) {
      throw new Error(`Unknown published paper category: ${category}`);
    }

    const weights = MATERIAL_CATEGORIES[category];
    const publicationPoints = Number(weights.publicationPoints);
    const totalPoints = Number(weights.points);
    const publicationCount = Number(contribution.contribution_count);
    const accreditedCount = Number(contribution.accredited_count);
    if (!Number.isSafeInteger(publicationPoints) ||
        !Number.isSafeInteger(totalPoints) ||
        publicationPoints < 0 ||
        publicationPoints > totalPoints) {
      throw new Error(`Invalid maker point weights for paper category: ${category}`);
    } else if (!Number.isSafeInteger(publicationCount) ||
        !Number.isSafeInteger(accreditedCount) ||
        publicationCount < 0 ||
        accreditedCount < 0 ||
        accreditedCount > publicationCount) {
      throw new Error(`Invalid publication counts for paper category: ${category}`);
    }

    makerPoints += publicationPoints * publicationCount +
      (totalPoints - publicationPoints) * accreditedCount;
    if (!Number.isSafeInteger(makerPoints)) {
      throw new RangeError('Maker point total exceeds the supported integer range.');
    }
  }
  return makerPoints;
}

// Recompute both ladders from source records so repeated calls cannot double-award points.
async function recalculateUserStanding(db, userId, activeTransaction) {
  if (!db || typeof db.execute !== 'function') {
    throw new TypeError('An @libsql/client-compatible database connection is required.');
  } else if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new TypeError('userId must be a positive safe integer.');
  }

  const recalculate = async (transaction) => {
    const userResult = await transaction.execute({
      sql: 'SELECT id FROM users WHERE id = ?',
      args: [userId]
    });
    if (userResult.rows.length === 0) {
      throw new RangeError(`Cannot recalculate standing for missing user ${userId}.`);
    }

    const papersResult = await transaction.execute({
      sql: `
        SELECT category,
               COUNT(*) AS contribution_count,
               SUM(CASE WHEN review_status = 'qualified' THEN 1 ELSE 0 END)
                 AS accredited_count
        FROM papers
        WHERE author_id = ?
        GROUP BY category
      `,
      args: [userId]
    });
    const makerPoints = calculateMakerPoints(papersResult.rows);

    const reviewsResult = await transaction.execute({
      sql: `
        SELECT COUNT(*) AS review_count
        FROM peer_reviews
        WHERE reviewer_id = ? AND is_helpful_verified = 1
      `,
      args: [userId]
    });
    const proofreaderPoints = Number(reviewsResult.rows[0].review_count) *
      PROOFREADER_POINTS_PER_REVIEW;

    const makerTitleResult = await transaction.execute({
      sql: `
        SELECT title_name
        FROM titles_catalog
        WHERE track_type = ? AND min_points <= ?
        ORDER BY min_points DESC
        LIMIT 1
      `,
      args: ['maker', makerPoints]
    });
    const proofreaderTitleResult = await transaction.execute({
      sql: `
        SELECT title_name
        FROM titles_catalog
        WHERE track_type = ? AND min_points <= ?
        ORDER BY min_points DESC
        LIMIT 1
      `,
      args: ['proofreader', proofreaderPoints]
    });
    const makerTitle = makerTitleResult.rows[0]
      ? makerTitleResult.rows[0].title_name
      : null;
    const proofreaderTitle = proofreaderTitleResult.rows[0]
      ? proofreaderTitleResult.rows[0].title_name
      : null;

    await transaction.execute({
      sql: `
        UPDATE users
        SET maker_points = ?,
            proofreader_points = ?,
            current_maker_title = ?,
            current_proofreader_title = ?
        WHERE id = ?
      `,
      args: [makerPoints, proofreaderPoints, makerTitle, proofreaderTitle, userId]
    });

    return {
      userId,
      makerPoints,
      proofreaderPoints,
      currentMakerTitle: makerTitle,
      currentProofreaderTitle: proofreaderTitle
    };
  };

  if (activeTransaction) {
    if (typeof activeTransaction.execute !== 'function') {
      throw new TypeError('activeTransaction must support parameterized execute calls.');
    }
    return recalculate(activeTransaction);
  }

  const transaction = await db.transaction('write');
  try {
    const standing = await recalculate(transaction);
    await transaction.commit();
    return standing;
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

// Export async, idempotent recalculation for publication and accreditation workflows.
module.exports = {
  calculateMakerPoints,
  recalculateUserStanding
};
