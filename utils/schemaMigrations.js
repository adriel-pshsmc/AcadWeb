'use strict';

let affiliationSchemaChecked = false;

async function ensureAffiliationColumns(db) {
  if (affiliationSchemaChecked) return;

  const [userCols, paperCols] = await Promise.all([
    db.execute({ sql: 'PRAGMA table_info(users)', args: [] }),
    db.execute({ sql: 'PRAGMA table_info(papers)', args: [] })
  ]);

  if (!userCols.rows.some((c) => c.name === 'batch')) {
    await db.execute({ sql: 'ALTER TABLE users ADD COLUMN batch TEXT', args: [] });
  }
  if (!userCols.rows.some((c) => c.name === 'affiliation')) {
    await db.execute({
      sql: "ALTER TABLE users ADD COLUMN affiliation TEXT DEFAULT 'Outsider / Guest'",
      args: []
    });
  }
  if (!paperCols.rows.some((c) => c.name === 'affiliation')) {
    await db.execute({
      sql: 'ALTER TABLE papers ADD COLUMN affiliation TEXT',
      args: []
    });
  }

  affiliationSchemaChecked = true;
}

module.exports = { ensureAffiliationColumns };