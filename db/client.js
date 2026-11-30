'use strict';

// Load local settings before choosing the local SQLite or remote Turso endpoint.
require('dotenv').config();
const { createClient } = require('@libsql/client');

// Treat the committed setup examples as unset so an unconfigured local checkout uses SQLite.
const databaseUrl = process.env.TURSO_DATABASE_URL === 'libsql://your-db-name.turso.io'
  ? undefined
  : process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN === 'your_turso_auth_token_here'
  ? undefined
  : process.env.TURSO_AUTH_TOKEN;

// Require the Turso URL and token together so partial cloud settings cannot silently fall back.
const hasDatabaseUrl = Boolean(databaseUrl);
const hasAuthToken = Boolean(authToken);

if (hasDatabaseUrl !== hasAuthToken) {
  throw new Error('Set both TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to use Turso.');
}

if (!hasDatabaseUrl && process.env.NODE_ENV === 'production') {
  throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required in production.');
}

// Use Turso with its database token when configured, otherwise use the local archive file.
const clientOptions = hasDatabaseUrl
  ? { url: databaseUrl, authToken }
  : { url: 'file:db/archive.db' };

// Export the configured libSQL client for database consumers to share.
module.exports = createClient(clientOptions);
