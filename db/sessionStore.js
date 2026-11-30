'use strict';

const session = require('express-session');

// Persist Express sessions in Turso so serverless requests share login state across cold starts.
class TursoSessionStore extends session.Store {
  // Bind the shared libSQL database client and ensure the sessions table exists before queries run.
  constructor(db) {
    super();
    this.db = db;
    this.ready = this.db.execute(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expired INTEGER NOT NULL
      )
    `);
  }

  // Look up a session by ID, delete it if expired, and return the parsed session object.
  async get(sid, callback) {
    try {
      await this.ready;
      const result = await this.db.execute({
        sql: 'SELECT sess, expired FROM sessions WHERE sid = ?',
        args: [sid]
      });
      const row = result.rows[0];

      if (!row) {
        return callback(null, null);
      }

      if (Number(row.expired) <= Date.now()) {
        await this.destroy(sid, () => {});
        return callback(null, null);
      }

      return callback(null, JSON.parse(row.sess));
    } catch (err) {
      return callback(err);
    }
  }

  // Insert or update a serialized session record along with its expiration timestamp.
  async set(sid, sess, callback) {
    try {
      await this.ready;
      const maxAge = sess && sess.cookie && typeof sess.cookie.maxAge === 'number'
        ? sess.cookie.maxAge
        : 24 * 60 * 60 * 1000;

      await this.db.execute({
        sql: `
          INSERT INTO sessions (sid, sess, expired)
          VALUES (?, ?, ?)
          ON CONFLICT(sid) DO UPDATE SET
            sess = excluded.sess,
            expired = excluded.expired
        `,
        args: [sid, JSON.stringify(sess), Date.now() + maxAge]
      });

      if (callback) callback(null);
    } catch (err) {
      if (callback) callback(err);
    }
  }

  // Remove a session from Turso when a user logs out or their session expires.
  async destroy(sid, callback) {
    try {
      await this.ready;
      await this.db.execute({
        sql: 'DELETE FROM sessions WHERE sid = ?',
        args: [sid]
      });

      if (callback) callback(null);
    } catch (err) {
      if (callback) callback(err);
    }
  }

  // Refresh the session's expiration timestamp on active requests without altering its payload.
  async touch(sid, sess, callback) {
    return this.set(sid, sess, callback);
  }
}

module.exports = TursoSessionStore;