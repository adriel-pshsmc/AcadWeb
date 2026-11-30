'use strict';

require('dotenv').config();

const path = require('node:path');
const { createClient } = require('@libsql/client');

const DEFAULT_DATABASE_PATH = path.join(__dirname, 'archive.db');
const SAMPLE_TURSO_URL = 'libsql://your-db-name.turso.io';
const SAMPLE_TURSO_TOKEN = 'your_turso_auth_token_here';
const RESET_TABLES = [
  'pending_registrations',
  'attachments',
  'comments',
  'peer_reviews',
  'panel_evaluations',
  'user_badges',
  'papers',
  'threads',
  'users'
];
const USAGE = [
  'Reset local archive: npm run reset-db -- --local --confirm',
  'Reset Turso archive: npm run reset-db -- --turso --confirm-turso <configured-database-host>'
].join('\n');

function resolveResetTarget(args, env = process.env) {
  if (args.length === 2 && args[0] === '--local' && args[1] === '--confirm') {
    return {
      kind: 'local',
      url: `file:${DEFAULT_DATABASE_PATH}`
    };
  }

  if (args.length === 3 && args[0] === '--turso' && args[1] === '--confirm-turso') {
    const databaseUrl = env.TURSO_DATABASE_URL;
    const authToken = env.TURSO_AUTH_TOKEN;
    if (!databaseUrl || !authToken ||
        databaseUrl === SAMPLE_TURSO_URL ||
        authToken === SAMPLE_TURSO_TOKEN) {
      throw new Error('Configured Turso credentials are required for a remote reset.');
    }

    let configuredUrl;
    try {
      configuredUrl = new URL(databaseUrl);
    } catch {
      throw new Error('TURSO_DATABASE_URL must be a valid URL for a remote reset.');
    }

    if (!['libsql:', 'https:'].includes(configuredUrl.protocol) ||
        !configuredUrl.hostname ||
        args[2].toLowerCase() !== configuredUrl.hostname.toLowerCase()) {
      throw new Error('Remote confirmation must exactly match the configured Turso database host.');
    }

    return {
      kind: 'turso',
      url: databaseUrl,
      authToken,
      host: configuredUrl.hostname
    };
  }

  throw new Error(USAGE);
}

async function resetArchive(db) {
  if (!db || typeof db.execute !== 'function' || typeof db.transaction !== 'function') {
    throw new TypeError('An @libsql/client-compatible database connection is required.');
  }

  await db.execute({ sql: 'PRAGMA foreign_keys = ON', args: [] });
  const foreignKeys = await db.execute({ sql: 'PRAGMA foreign_keys', args: [] });
  if (!foreignKeys.rows[0] || Number(foreignKeys.rows[0].foreign_keys) !== 1) {
    throw new Error('SQLite foreign-key enforcement could not be enabled for the reset.');
  }

  const transaction = await db.transaction('write');
  try {
    for (const table of RESET_TABLES) {
      const tableResult = await transaction.execute({
        sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        args: [table]
      });
      if (tableResult.rows.length === 0) {
        throw new Error(
          `Cannot reset an uninitialized database; missing table: ${table}. Run npm run init-db first.`
        );
      }
    }

    for (const table of RESET_TABLES) {
      await transaction.execute({ sql: `DELETE FROM ${table}`, args: [] });
    }

    const violations = await transaction.execute({
      sql: 'PRAGMA foreign_key_check',
      args: []
    });
    if (violations.rows.length > 0) {
      throw new Error('Archive reset left one or more foreign-key violations.');
    }

    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

async function runReset(args = process.argv.slice(2), env = process.env) {
  const target = resolveResetTarget(args, env);
  const db = createClient(target.kind === 'turso'
    ? { url: target.url, authToken: target.authToken }
    : { url: target.url });

  try {
    await resetArchive(db);
    if (target.kind === 'turso') {
      console.log(
        `Cleared account and archive data from confirmed Turso database ${target.host}; schema and catalogs were retained.`
      );
    } else {
      console.log('Cleared account and archive data from local db/archive.db; schema and catalogs were retained.');
    }
  } finally {
    await db.close();
  }
}

if (require.main === module) {
  runReset().catch((error) => {
    console.error('Database reset failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  resetArchive,
  resolveResetTarget
};
