'use strict';

// Use Node's built-in crypto primitives for salted password hashes and
// timing-safe password verification.
const crypto = require('node:crypto');
const nodemailer = require('nodemailer');
const taxonomy = require('../config/taxonomy');

const { ACADEMIC_SUBJECTS, INTERNATIONAL_OLYMPIADS } = taxonomy;
const USER_AFFILIATIONS = taxonomy.USER_AFFILIATIONS || Object.freeze([
  'PSHS - Main Campus (Diliman)',
  'PSHS - Ilocos Region Campus',
  'PSHS - Cagayan Valley Campus',
  'PSHS - Cordillera Administrative Region Campus',
  'PSHS - Central Luzon Campus',
  'PSHS - Calabarzon Region Campus',
  'PSHS - MIMAROPA Region Campus',
  'PSHS - Bicol Region Campus',
  'PSHS - Western Visayas Campus',
  'PSHS - Central Visayas Campus',
  'PSHS - Eastern Visayas Campus',
  'PSHS - Negros Island Region Campus',
  'PSHS - Central Mindanao Campus',
  'PSHS - Southern Mindanao Campus',
  'PSHS - SOCCSKSARGEN Region Campus',
  'PSHS - Caraga Region Campus',
  'PSHS - Zamboanga Peninsula Region Campus',
  'Teacher / Faculty',
  'Outsider / Guest'
]);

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
const CODE_BYTES = 6;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RESEND_DELAY_MS = 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;
const AFFILIATION_LIMIT = 10;
const SUBJECT_INTERESTS = Object.freeze([
  ...ACADEMIC_SUBJECTS,
  ...INTERNATIONAL_OLYMPIADS.map((event) => event.code)
]);
const verificationSecret = process.env.EMAIL_VERIFICATION_SECRET ||
  crypto.randomBytes(32).toString('hex');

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
    affiliation: '',
    batchYear: '',
    affiliations: [],
    affiliationsText: '',
    orgTags: [],
    subjectInterests: []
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

  const submittedAffiliation = typeof body.affiliation === 'string'
    ? body.affiliation.trim()
    : '';
  if (!USER_AFFILIATIONS.includes(submittedAffiliation)) {
    errors.push('Select a valid campus or role affiliation.');
  } else {
    values.affiliation = submittedAffiliation;
  }

  const rawBatch = typeof body.batch_year === 'string' ? body.batch_year.trim() : '';
  const isPshsStudent = values.affiliation.startsWith('PSHS');
  if (rawBatch === '') {
    if (isPshsStudent) {
      errors.push('Enter a four-digit PSHS batch year.');
    } else {
      values.batchYear = null;
    }
  } else if (!/^\d{4}$/.test(rawBatch)) {
    errors.push('Enter a four-digit batch year.');
  } else if (Number(rawBatch) < 2000 || Number(rawBatch) > 2100) {
    errors.push('Batch year must be between 2000 and 2100.');
  } else {
    values.batchYear = Number(rawBatch);
  }

  const rawAffiliations = body.affiliations === undefined || body.affiliations === ''
    ? []
    : typeof body.affiliations === 'string'
      ? body.affiliations.split(/\r?\n/)
      : Array.isArray(body.affiliations)
        ? body.affiliations
        : null;
  if (rawAffiliations === null) {
    errors.push('Affiliations must be submitted as text.');
  } else if (typeof body.affiliations === 'string' && body.affiliations.length > 1200) {
    errors.push('Affiliations must be 1200 characters or fewer.');
  } else if (rawAffiliations.some((item) => typeof item !== 'string')) {
    errors.push('Each affiliation must be submitted as text.');
  } else {
    const affiliations = rawAffiliations.map((item) => item.trim()).filter(Boolean);
    if (affiliations.some((item) => item.length > 120)) {
      errors.push('Each affiliation must be 120 characters or fewer.');
    } else if (affiliations.length > AFFILIATION_LIMIT) {
      errors.push(`Enter no more than ${AFFILIATION_LIMIT} affiliations.`);
    } else {
      values.affiliations = Array.from(new Set(affiliations));
    }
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

  let submittedInterests = [];
  if (body.subject_interests === undefined || body.subject_interests === '') {
    submittedInterests = [];
  } else if (typeof body.subject_interests === 'string') {
    submittedInterests = [body.subject_interests];
  } else if (Array.isArray(body.subject_interests)) {
    submittedInterests = body.subject_interests;
  } else {
    errors.push('Choose subject interests from the listed options.');
  }

  if (submittedInterests.length > SUBJECT_INTERESTS.length) {
    errors.push('Choose only listed subject interests.');
  } else if (submittedInterests.some((interest) => {
    return typeof interest !== 'string' || !SUBJECT_INTERESTS.includes(interest);
  })) {
    errors.push('Choose subject interests from the listed options.');
  } else {
    values.subjectInterests = Array.from(new Set(submittedInterests));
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
    orgTagOptions: ORG_TAG_OPTIONS,
    subjectInterests: SUBJECT_INTERESTS,
    userAffiliations: USER_AFFILIATIONS
  });
}

// Require the SMTP settings needed to deliver account-verification messages.
function createSmtpTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const from = process.env.SMTP_FROM;
  const username = process.env.SMTP_USER;
  const password = process.env.SMTP_PASS;
  const secureSetting = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE.toLowerCase()
    : undefined;

  if (!host || !from || !Number.isInteger(port) || port < 1 || port > 65535 ||
      Boolean(username) !== Boolean(password)) {
    throw new Error('Configure SMTP_HOST, SMTP_PORT, SMTP_FROM, and matching SMTP_USER/SMTP_PASS values.');
  }
  if (secureSetting !== undefined && !['true', 'false'].includes(secureSetting.toLowerCase())) {
    throw new Error('SMTP_SECURE must be either true or false.');
  }

  const secure = secureSetting === undefined ? port === 465 : secureSetting === 'true';
  return {
    from,
    transporter: nodemailer.createTransport({
      host,
      port,
      secure,
      ...(username ? { auth: { user: username, pass: password } } : {})
    })
  };
}

// Hash short-lived codes with a server-side secret so database reads do not expose them.
function hashVerificationCode(email, code) {
  return crypto.createHmac('sha256', verificationSecret)
    .update(`${email}\0${code}`)
    .digest('hex');
}

// Deliver the code as plain text; the database stores only its keyed digest.
async function sendVerificationCode(email, code, mailConfig) {
  await mailConfig.transporter.sendMail({
    from: mailConfig.from,
    to: email,
    subject: 'Your La Codex Agham verification code',
    text: `Your La Codex Agham email verification code is ${code}. It expires in 10 minutes.`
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
    role: user.role,
    affiliation: user.affiliation || null,
    batch_year: user.batch_year ? Number(user.batch_year) : null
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

// Display the scholar registration form and available taxonomy options.
function showRegister(req, res) {
  return renderAuthPage(res, 'register', {
    displayName: '',
    username: '',
    email: '',
    affiliation: '',
    batchYear: '',
    affiliations: [],
    affiliationsText: '',
    orgTags: [],
    subjectInterests: []
  }, [], 200);
}

// Keep registration values in one shape for errors, code entry, and retry forms.
function registrationFormValues(input) {
  return {
    ...input.values,
    batchYear: input.values.batchYear ?? '',
    affiliationsText: input.values.affiliations.join('\n')
  };
}

// Start an email-verification challenge without creating a user account.
async function register(req, res, next) {
  const input = validateRegistrationInput(req.body);
  const values = registrationFormValues(input);
  if (input.errors.length > 0) {
    return renderAuthPage(res, 'register', values, input.errors, 400);
  }
  if (process.env.NODE_ENV === 'production' &&
      (!process.env.EMAIL_VERIFICATION_SECRET ||
       process.env.EMAIL_VERIFICATION_SECRET.length < 32)) {
    return next(new Error('EMAIL_VERIFICATION_SECRET must be at least 32 characters in production.'));
  }

  let mailConfig;
  try {
    mailConfig = createSmtpTransport();
  } catch (error) {
    console.error(`Email verification is not configured: ${error.message}`);
    return renderAuthPage(res, 'register', values, [
      'Email verification is temporarily unavailable. Please try again later.'
    ], 503);
  }

  const now = Date.now();
  const code = String(crypto.randomInt(0, 10 ** CODE_BYTES)).padStart(CODE_BYTES, '0');
  let transaction;
  try {
    const db = getDatabase(req);
    transaction = await db.transaction('write');
    await transaction.execute({
      sql: 'DELETE FROM pending_registrations WHERE expires_at <= ?',
      args: [now]
    });
    const duplicateResult = await transaction.execute({
      sql: `
        SELECT id FROM users
        WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE
        LIMIT 1
      `,
      args: [input.values.username, input.values.email]
    });
    if (duplicateResult.rows.length > 0) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(
        res,
        'register',
        values,
        ['That username or email is already registered.'],
        409
      );
    }

    const pendingResult = await transaction.execute({
      sql: `
        SELECT username, email, last_sent_at
        FROM pending_registrations
        WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE
      `,
      args: [input.values.email, input.values.username]
    });
    const emailPending = pendingResult.rows.find((row) =>
      String(row.email).toLowerCase() === input.values.email);
    const usernamePending = pendingResult.rows.find((row) =>
      String(row.username).toLowerCase() === input.values.username);
    if (usernamePending && String(usernamePending.email).toLowerCase() !== input.values.email) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'register', values, [
        'That username is already awaiting email confirmation.'
      ], 409);
    }
    if (emailPending && now - Number(emailPending.last_sent_at) < CODE_RESEND_DELAY_MS) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'verify', { email: input.values.email }, [
        'A verification code was recently sent. Check your email or wait before requesting another.'
      ], 200);
    }

    await transaction.execute({
      sql: `
        INSERT INTO pending_registrations
          (username, display_name, email, password_hash, batch_year, affiliation,
           affiliations, org_tags, subject_interests, verification_hash, attempts,
           created_at, expires_at, last_sent_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET
          username = excluded.username,
          display_name = excluded.display_name,
          password_hash = excluded.password_hash,
          batch_year = excluded.batch_year,
          affiliation = excluded.affiliation,
          affiliations = excluded.affiliations,
          org_tags = excluded.org_tags,
          subject_interests = excluded.subject_interests,
          verification_hash = excluded.verification_hash,
          attempts = 0,
          created_at = excluded.created_at,
          expires_at = excluded.expires_at,
          last_sent_at = excluded.last_sent_at
      `,
      args: [
        input.values.username,
        input.values.displayName,
        input.values.email,
        hashPassword(input.password),
        input.values.batchYear ?? 0,
        input.values.affiliation,
        JSON.stringify(input.values.affiliations),
        input.values.orgTags.join(','),
        JSON.stringify(input.values.subjectInterests),
        hashVerificationCode(input.values.email, code),
        now,
        now + CODE_TTL_MS,
        now
      ]
    });
    await transaction.commit();
    transaction = null;

    try {
      await sendVerificationCode(input.values.email, code, mailConfig);
    } catch (error) {
      console.error(`Could not send email verification message: ${error.message}`);
      await db.execute({
        sql: 'UPDATE pending_registrations SET last_sent_at = ? WHERE email = ?',
        args: [now - CODE_RESEND_DELAY_MS, input.values.email]
      });
      return renderAuthPage(res, 'verify', { email: input.values.email }, [
        'We could not send the verification code. Please request a new code and try again.'
      ], 503);
    }

    return renderAuthPage(res, 'verify', { email: input.values.email }, [], 200);
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        error.code === 'SQLITE_CONSTRAINT' ||
        /UNIQUE constraint failed/i.test(error.message || '')) {
      return renderAuthPage(res, 'register', values, [
        'That username or email is already registered or awaiting confirmation.'
      ], 409);
    }
    return next(error);
  }
}

// Verify the emailed code, then create the account and its session atomically.
async function verifyRegistration(req, res, next) {
  const body = req.body;
  const email = body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const code = body && typeof body.code === 'string' ? body.code.trim() : '';
  const errors = [];
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push('Enter the email address used during registration.');
  }
  if (!new RegExp(`^\\d{${CODE_BYTES}}$`).test(code)) {
    errors.push(`Enter the ${CODE_BYTES}-digit verification code.`);
  }
  if (errors.length > 0) {
    return renderAuthPage(res, 'verify', { email }, errors, 400);
  }

  let transaction;
  try {
    const db = getDatabase(req);
    transaction = await db.transaction('write');
    const pendingResult = await transaction.execute({
      sql: 'SELECT * FROM pending_registrations WHERE email = ? COLLATE NOCASE LIMIT 1',
      args: [email]
    });
    const pending = pendingResult.rows[0];
    if (!pending) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'register', {
        displayName: '',
        username: '',
        email,
        affiliation: '',
        batchYear: '',
        affiliations: [],
        orgTags: [],
        subjectInterests: []
      }, ['No active registration was found. Please submit the registration form again.'], 400);
    }
    if (Number(pending.expires_at) <= Date.now()) {
      await transaction.execute({
        sql: 'DELETE FROM pending_registrations WHERE id = ?',
        args: [pending.id]
      });
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'verify', { email }, [
        'This code has expired. Start registration again to receive a new code.'
      ], 410);
    }
    if (Number(pending.attempts) >= CODE_MAX_ATTEMPTS) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'verify', { email }, [
        'Too many incorrect attempts. Request a new code before trying again.'
      ], 429);
    }

    const expectedHash = Buffer.from(String(pending.verification_hash), 'hex');
    const actualHash = Buffer.from(hashVerificationCode(email, code), 'hex');
    if (expectedHash.length !== actualHash.length ||
        !crypto.timingSafeEqual(expectedHash, actualHash)) {
      await transaction.execute({
        sql: 'UPDATE pending_registrations SET attempts = attempts + 1 WHERE id = ?',
        args: [pending.id]
      });
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'verify', { email }, [
        'That verification code is incorrect.'
      ], 400);
    }

    const storedBatchYear = Number(pending.batch_year) >= 2000 ? Number(pending.batch_year) : 0;

    const insert = await transaction.execute({
      sql: `
        INSERT INTO users
          (username, display_name, email, password_hash, batch_year, affiliation,
           affiliations, org_tags, subject_interests, email_verified_at, role)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scholar')
      `,
      args: [
        pending.username,
        pending.display_name,
        pending.email,
        pending.password_hash,
        storedBatchYear,
        pending.affiliation,
        pending.affiliations,
        pending.org_tags,
        pending.subject_interests,
        new Date().toISOString()
      ]
    });
    const userResult = await transaction.execute({
      sql: `
        SELECT id, username, display_name, email, batch_year, affiliation,
               affiliations, org_tags, subject_interests, role
        FROM users WHERE id = ?
      `,
      args: [insert.lastInsertRowid]
    });
    const user = userResult.rows[0];
    if (!user) {
      throw new Error('Verified scholar could not be loaded after account creation.');
    }
    await transaction.execute({
      sql: 'DELETE FROM pending_registrations WHERE id = ?',
      args: [pending.id]
    });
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
      return renderAuthPage(res, 'register', {
        displayName: '',
        username: '',
        email,
        affiliation: '',
        batchYear: '',
        affiliations: [],
        orgTags: [],
        subjectInterests: []
      }, ['That username or email is already registered. Please start again with different details.'], 409);
    }
    return next(error);
  }
}

// Resend a code only for an active pending registration and enforce a cooldown.
async function resendVerification(req, res, next) {
  const email = req.body && typeof req.body.email === 'string'
    ? req.body.email.trim().toLowerCase()
    : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return renderAuthPage(res, 'verify', { email }, [
      'Enter the email address used during registration.'
    ], 400);
  }
  if (process.env.NODE_ENV === 'production' &&
      (!process.env.EMAIL_VERIFICATION_SECRET ||
       process.env.EMAIL_VERIFICATION_SECRET.length < 32)) {
    return next(new Error('EMAIL_VERIFICATION_SECRET must be at least 32 characters in production.'));
  }

  let mailConfig;
  try {
    mailConfig = createSmtpTransport();
  } catch (error) {
    console.error(`Email verification is not configured: ${error.message}`);
    return renderAuthPage(res, 'verify', { email }, [
      'Email verification is temporarily unavailable. Please try again later.'
    ], 503);
  }

  const db = getDatabase(req);
  const now = Date.now();
  const code = String(crypto.randomInt(0, 10 ** CODE_BYTES)).padStart(CODE_BYTES, '0');
  let transaction;
  try {
    transaction = await db.transaction('write');
    const pendingResult = await transaction.execute({
      sql: `
        SELECT id, expires_at, last_sent_at
        FROM pending_registrations WHERE email = ? COLLATE NOCASE LIMIT 1
      `,
      args: [email]
    });
    const pending = pendingResult.rows[0];
    if (!pending) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'register', {
        displayName: '',
        username: '',
        email,
        affiliation: '',
        batchYear: '',
        affiliations: [],
        orgTags: [],
        subjectInterests: []
      }, ['No active registration was found. Please submit the registration form again.'], 400);
    }
    if (Number(pending.expires_at) <= now) {
      await transaction.execute({
        sql: 'DELETE FROM pending_registrations WHERE id = ?',
        args: [pending.id]
      });
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'verify', { email }, [
        'This registration has expired. Start again to receive a new code.'
      ], 410);
    }
    const waitMs = CODE_RESEND_DELAY_MS - (now - Number(pending.last_sent_at));
    if (waitMs > 0) {
      await transaction.commit();
      transaction = null;
      return renderAuthPage(res, 'verify', { email }, [
        `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting another code.`
      ], 429);
    }
    await transaction.execute({
      sql: `
        UPDATE pending_registrations
        SET verification_hash = ?, attempts = 0, created_at = ?, expires_at = ?, last_sent_at = ?
        WHERE id = ?
      `,
      args: [hashVerificationCode(email, code), now, now + CODE_TTL_MS, now, pending.id]
    });
    await transaction.commit();
    transaction = null;
  } catch (error) {
    if (transaction) {
      await transaction.rollback();
    }
    return next(error);
  }

  try {
    await sendVerificationCode(email, code, mailConfig);
    return renderAuthPage(res, 'verify', { email }, [], 200);
  } catch (error) {
    console.error(`Could not resend email verification message: ${error.message}`);
    await db.execute({
      sql: 'UPDATE pending_registrations SET last_sent_at = ? WHERE email = ?',
      args: [now - CODE_RESEND_DELAY_MS, email]
    });
    return renderAuthPage(res, 'verify', { email }, [
      'We could not send the verification code. Please request a new code and try again.'
    ], 503);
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
  verifyRegistration,
  resendVerification,
  logout
};