'use strict';

// Use Node's built-in crypto primitives for salted password hashes and
// timing-safe password verification.
const crypto = require('node:crypto');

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

// Resolve the shared asynchronous database or let Express handle setup errors.
function getDatabase(req) {
  const db = req.app && req.app.locals && req.app.locals.db;
  if (!db || typeof db.execute !== 'function') {
    throw new Error('Authentication routes require an @libsql/client connection.');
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

// Replace the pre-auth session ID and persist identity before redirecting.
async function establishSession(req, res, user) {
  await new Promise((resolve, reject) => {
    req.session.regenerate((error) => error ? reject(error) : resolve());
  });

  req.session.user = {
    id: Number(user.id),
    username: user.username,
    display_name: user.display_name,
    role: user.role
  };
  await new Promise((resolve, reject) => {
    req.session.save((error) => error ? reject(error) : resolve());
  });
  return res.redirect('/');
}

// Display the public login form.
function showLogin(req, res) {
  return renderAuthPage(res, 'login', { identifier: '' }, [], 200);
}

// Authenticate by username or email and reject bad credentials uniformly.
async function login(req, res, next) {
  const input = validateLoginInput(req.body);
  if (input.errors.length > 0) {
    return renderAuthPage(res, 'login', { identifier: input.identifier }, input.errors, 400);
  }

  try {
    const db = getDatabase(req);
    const result = await db.execute({
      sql: `
        SELECT id, username, display_name, email, password_hash, batch_year,
               affiliation, org_tags, role
        FROM users
        WHERE username = ? COLLATE NOCASE
           OR email = ? COLLATE NOCASE
        LIMIT 1
      `,
      args: [input.identifier, input.identifier]
    });
    const user = result.rows[0];
    if (!user || !verifyPassword(input.password, user.password_hash)) {
      return renderAuthPage(
        res,
        'login',
        { identifier: input.identifier },
        ['Username/email or password is incorrect.'],
        401
      );
    }
    return await establishSession(req, res, user);
  } catch (error) {
    return next(error);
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
async function register(req, res, next) {
  const input = validateRegistrationInput(req.body);
  if (input.errors.length > 0) {
    return renderAuthPage(res, 'register', input.values, input.errors, 400);
  }

  let transaction;
  try {
    const db = getDatabase(req);
    transaction = await db.transaction('write');
    const usernameResult = await transaction.execute({
      sql: 'SELECT id FROM users WHERE username = ? COLLATE NOCASE LIMIT 1',
      args: [input.values.username]
    });
    const emailResult = await transaction.execute({
      sql: 'SELECT id FROM users WHERE email = ? COLLATE NOCASE LIMIT 1',
      args: [input.values.email]
    });
    if (usernameResult.rows.length > 0 || emailResult.rows.length > 0) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(
        res,
        'register',
        input.values,
        ['That username or email is already registered.'],
        409
      );
    }

    const insert = await transaction.execute({
      sql: `
        INSERT INTO users
          (username, display_name, email, password_hash, batch_year,
           affiliation, org_tags, role)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'scholar')
      `,
      args: [
        input.values.username,
        input.values.displayName,
        input.values.email,
        hashPassword(input.password),
        input.values.batchYear,
        input.values.affiliation || null,
        input.values.orgTags.join(',')
      ]
    });
    const userResult = await transaction.execute({
      sql: `
        SELECT id, username, display_name, email, batch_year, affiliation,
               org_tags, role
        FROM users
        WHERE id = ?
      `,
      args: [insert.lastInsertRowid]
    });
    const user = userResult.rows[0];
    if (!user) {
      throw new Error('Registered scholar could not be loaded after insertion.');
    }
    await transaction.commit();
    transaction = null;

    return await establishSession(req, res, user);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        error.code === 'SQLITE_CONSTRAINT' ||
        /UNIQUE constraint failed/i.test(error.message || '')) {
      return renderAuthPage(
        res,
        'register',
        input.values,
        ['That username or email is already registered.'],
        409
      );
    }
    return next(error);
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
async function logout(req, res, next) {
  if (!req.session) {
    clearSessionCookie(res);
    return res.redirect('/');
  }

  try {
    await new Promise((resolve, reject) => {
      req.session.destroy((error) => error ? reject(error) : resolve());
    });
    clearSessionCookie(res);
    return res.redirect('/');
  } catch (error) {
    return next(error);
  }
}

// Export request handlers; validation and cryptographic helpers remain private.
module.exports = {
  showLogin,
  login,
  showRegister,
  register,
  logout
};
