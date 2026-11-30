'use strict';

// Use Node's built-in crypto primitives for salted password hashes and
// timing-safe password verification.
const crypto = require('node:crypto');
const statementsByDatabase = new WeakMap();

// Offer only known PSHS-MC training groups; this never grants committee roles.
const ORG_TAG_OPTIONS = Object.freeze([
  'MTP',
  'TrOPhy',
  'Jr. Team Bio',
  'DiscMath',
  'AstroPhy',
  'WebDev'
]);
const PASSWORD_HASH_BYTES = 64;

// Prepare fixed identity lookups and account creation once per SQLite connection.
function prepareStatements(db) {
  return {
    findLoginUser: db.prepare(`
      SELECT id, username, display_name, email, password_hash, batch_year,
             affiliation, org_tags, role
      FROM users
      WHERE username = @identifier COLLATE NOCASE
         OR email = @identifier COLLATE NOCASE
      LIMIT 1
    `),
    findUsername: db.prepare(`
      SELECT id FROM users WHERE username = ? COLLATE NOCASE LIMIT 1
    `),
    findEmail: db.prepare(`
      SELECT id FROM users WHERE email = ? COLLATE NOCASE LIMIT 1
    `),
    insertUser: db.prepare(`
      INSERT INTO users
        (username, display_name, email, password_hash, batch_year,
         affiliation, org_tags, role)
      VALUES
        (@username, @displayName, @email, @passwordHash, @batchYear,
         @affiliation, @orgTags, 'scholar')
    `),
    getUserById: db.prepare(`
      SELECT id, username, display_name, email, batch_year, affiliation,
             org_tags, role
      FROM users
      WHERE id = ?
    `)
  };
}

// Reuse prepared queries only with the database connection that created them.
function getStatements(db) {
  if (!statementsByDatabase.has(db)) {
    statementsByDatabase.set(db, prepareStatements(db));
  }
  return statementsByDatabase.get(db);
}

// Validate the common form-object shape before reading named fields.
function isFormObject(body) {
  return Boolean(body && typeof body === 'object' && !Array.isArray(body));
}

// Check login input manually while preserving the password exactly as entered.
function validateLoginInput(body) {
  const errors = [];
  let identifier = '';
  let password = '';

  if (!isFormObject(body)) {
    errors.push('Enter your username or email and password.');
    return { errors, identifier, password };
  }

  if (typeof body.identifier !== 'string' || body.identifier.trim() === '') {
    errors.push('Enter your username or email.');
  } else if (body.identifier.trim().length > 254) {
    errors.push('Username or email must be 254 characters or fewer.');
  } else {
    identifier = body.identifier.trim();
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push('Enter your password.');
  } else if (body.password.length > 128) {
    errors.push('Password must be 128 characters or fewer.');
  } else {
    password = body.password;
  }

  return { errors, identifier, password };
}

// Collect registration values and apply explicit manual validation to every field.
function validateRegistrationInput(body) {
  const errors = [];
  const values = {
    displayName: '',
    username: '',
    email: '',
    batchYear: '',
    affiliation: '',
    orgTags: []
  };
  let password = '';

  if (!isFormObject(body)) {
    errors.push('Complete the registration form.');
    return { errors, values, password };
  }

  if (typeof body.display_name !== 'string' || body.display_name.trim() === '') {
    errors.push('Display name is required.');
  } else if (body.display_name.trim().length > 100) {
    errors.push('Display name must be 100 characters or fewer.');
  } else {
    values.displayName = body.display_name.trim();
  }

  if (typeof body.username !== 'string' ||
      !/^[A-Za-z0-9_]{3,30}$/.test(body.username.trim())) {
    errors.push('Username must be 3–30 letters, numbers, or underscores.');
  } else {
    values.username = body.username.trim().toLowerCase();
  }

  if (typeof body.email !== 'string' || body.email.trim() === '') {
    errors.push('Email is required.');
  } else if (body.email.trim().length > 254 ||
             !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
    errors.push('Enter a valid email address.');
  } else {
    values.email = body.email.trim().toLowerCase();
  }

  if (typeof body.batch_year !== 'string' || !/^\d{4}$/.test(body.batch_year)) {
    errors.push('Enter a four-digit PSHS-MC batch year.');
  } else if (Number(body.batch_year) < 2000 || Number(body.batch_year) > 2100) {
    errors.push('Batch year must be between 2000 and 2100.');
  } else {
    values.batchYear = Number(body.batch_year);
  }

  if (body.affiliation === undefined || body.affiliation === '') {
    values.affiliation = '';
  } else if (typeof body.affiliation !== 'string') {
    errors.push('Affiliation must be text.');
  } else if (body.affiliation.trim().length > 120) {
    errors.push('Affiliation must be 120 characters or fewer.');
  } else {
    values.affiliation = body.affiliation.trim();
  }

  let submittedOrgTags = [];
  if (body.org_tags === undefined || body.org_tags === '') {
    submittedOrgTags = [];
  } else if (typeof body.org_tags === 'string') {
    submittedOrgTags = body.org_tags.split(',').map((tag) => tag.trim()).filter(Boolean);
  } else if (Array.isArray(body.org_tags)) {
    submittedOrgTags = body.org_tags;
  } else {
    errors.push('Choose organization tags from the listed options.');
  }

  if (submittedOrgTags.length > ORG_TAG_OPTIONS.length) {
    errors.push('Choose only listed organization tags.');
  } else if (submittedOrgTags.some((tag) => {
    return typeof tag !== 'string' || !ORG_TAG_OPTIONS.includes(tag);
  })) {
    errors.push('Choose organization tags from the listed options.');
  } else {
    values.orgTags = Array.from(new Set(submittedOrgTags));
  }

  if (typeof body.password !== 'string' || body.password.length < 8) {
    errors.push('Password must contain at least 8 characters.');
  } else if (body.password.length > 128) {
    errors.push('Password must be 128 characters or fewer.');
  } else {
    password = body.password;
  }

  if (typeof body.confirm_password !== 'string' ||
      body.confirm_password !== body.password) {
    errors.push('Password confirmation must match.');
  }

  return { errors, values, password };
}

// Store a versioned scrypt hash with a fresh random salt for every account.
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, PASSWORD_HASH_BYTES);
  return `scrypt$${salt}$${derivedKey.toString('hex')}`;
}

// Recompute the fixed-length scrypt key and compare it without timing leakage.
function verifyPassword(password, passwordHash) {
  if (typeof passwordHash !== 'string') {
    return false;
  }

  const parts = passwordHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt' ||
      !/^[a-f0-9]{32}$/.test(parts[1]) ||
      !/^[a-f0-9]{128}$/.test(parts[2])) {
    return false;
  }

  const expectedKey = Buffer.from(parts[2], 'hex');
  const actualKey = crypto.scryptSync(password, parts[1], PASSWORD_HASH_BYTES);
  return crypto.timingSafeEqual(actualKey, expectedKey);
}

// Resolve the shared database, explicitly surfacing a missing app connection.
function getDatabase(req, res) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.prepare !== 'function') {
    console.error('Authentication route has no configured SQLite database connection.');
    res.status(500).type('text').send('Authentication is temporarily unavailable.');
    return null;
  }
  return db;
}

// Render the common auth page with escaped values and field-level errors.
function renderAuthPage(res, mode, values, errors, statusCode) {
  return res.status(statusCode).render('auth', {
    mode,
    formValues: values,
    errors,
    orgTagOptions: ORG_TAG_OPTIONS
  });
}

// Replace the pre-auth session ID, save the authenticated identity, then redirect.
function establishSession(req, res, user) {
  req.session.regenerate((regenerateError) => {
    if (regenerateError) {
      console.error('Could not regenerate the authenticated session.', regenerateError);
      return res.status(500).type('text').send('Sign-in could not be completed.');
    }

    req.session.user = {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role
    };
    req.session.save((saveError) => {
      if (saveError) {
        console.error('Could not save the authenticated session.', saveError);
        return res.status(500).type('text').send('Sign-in could not be completed.');
      }
      return res.redirect('/');
    });
  });
}

// Display the public login form.
function showLogin(req, res) {
  return renderAuthPage(res, 'login', { identifier: '' }, [], 200);
}

// Authenticate by username or email and reject bad credentials uniformly.
function login(req, res) {
  const input = validateLoginInput(req.body);
  if (input.errors.length > 0) {
    return renderAuthPage(res, 'login', { identifier: input.identifier }, input.errors, 400);
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const user = getStatements(db).findLoginUser.get({ identifier: input.identifier });
    if (!user || !verifyPassword(input.password, user.password_hash)) {
      return renderAuthPage(
        res,
        'login',
        { identifier: input.identifier },
        ['Username/email or password is incorrect.'],
        401
      );
    }
    return establishSession(req, res, user);
  } catch (error) {
    console.error('Authentication lookup failed.', error);
    return res.status(500).type('text').send('Sign-in could not be completed.');
  }
}

// Display the scholar registration form and available optional organization tags.
function showRegister(req, res) {
  return renderAuthPage(res, 'register', {
    displayName: '',
    username: '',
    email: '',
    batchYear: '',
    affiliation: '',
    orgTags: []
  }, [], 200);
}

// Validate, hash, and insert a scholar account without accepting a role from the form.
function register(req, res) {
  const input = validateRegistrationInput(req.body);
  if (input.errors.length > 0) {
    return renderAuthPage(res, 'register', input.values, input.errors, 400);
  }

  const db = getDatabase(req, res);
  if (!db) {
    return;
  }

  try {
    const statements = getStatements(db);
    const result = db.transaction(() => {
      if (statements.findUsername.get(input.values.username) ||
          statements.findEmail.get(input.values.email)) {
        return { kind: 'duplicate' };
      }

      const insert = statements.insertUser.run({
        username: input.values.username,
        displayName: input.values.displayName,
        email: input.values.email,
        passwordHash: hashPassword(input.password),
        batchYear: input.values.batchYear,
        affiliation: input.values.affiliation || null,
        orgTags: input.values.orgTags.join(',')
      });
      return {
        kind: 'created',
        user: statements.getUserById.get(insert.lastInsertRowid)
      };
    })();

    if (result.kind === 'duplicate') {
      return renderAuthPage(
        res,
        'register',
        input.values,
        ['That username or email is already registered.'],
        409
      );
    }
    return establishSession(req, res, result.user);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return renderAuthPage(
        res,
        'register',
        input.values,
        ['That username or email is already registered.'],
        409
      );
    }
    console.error('Scholar registration failed.', error);
    return res.status(500).type('text').send('Registration could not be completed.');
  }
}

// Match the cookie attributes configured by app.js when expiring the session.
function clearSessionCookie(res) {
  res.clearCookie('archive.sid', {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production'
  });
}

// Destroy the session and remove its cookie before returning to the archive.
function logout(req, res) {
  if (!req.session) {
    clearSessionCookie(res);
    return res.redirect('/');
  }

  req.session.destroy((error) => {
    if (error) {
      console.error('Could not destroy the authenticated session.', error);
      return res.status(500).type('text').send('Sign-out could not be completed.');
    }
    clearSessionCookie(res);
    return res.redirect('/');
  });
}

// Export request handlers; validation and cryptographic helpers remain private.
module.exports = {
  showLogin,
  login,
  showRegister,
  register,
  logout
};
