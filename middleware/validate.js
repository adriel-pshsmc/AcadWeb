'use strict';

// Validators use the same canonical taxonomy as forms and database seed data.
const {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS,
  MATERIAL_CATEGORIES
} = require('../config/taxonomy');

// Convert common HTML checkbox encodings into booleans and reject ambiguous input.
function normalizeAnonymousFlag(body, errors) {
  const field = 'is_anonymous';
  const hasField = Object.prototype.hasOwnProperty.call(body, field);

  if (!hasField) {
    body[field] = false;
  } else if (body[field] === true || body[field] === 1 ||
             body[field] === '1' || body[field] === 'true' || body[field] === 'on') {
    body[field] = true;
  } else if (body[field] === false || body[field] === 0 || body[field] === '' ||
             body[field] === '0' || body[field] === 'false' || body[field] === 'off') {
    body[field] = false;
  } else {
    errors.push('is_anonymous must be a checkbox value.');
  }
}

// Validate an integer supplied as a number or a non-empty numeric form value.
function isIntegerInRange(value, minimum, maximum) {
  let numericValue;

  if (typeof value === 'number') {
    numericValue = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    numericValue = Number(value);
  } else {
    return false;
  }

  if (!Number.isInteger(numericValue)) {
    return false;
  } else if (numericValue < minimum || numericValue > maximum) {
    return false;
  }

  return true;
}

// Stop invalid requests with field-level errors; valid requests continue to controllers.
function finishValidation(req, res, next, errors) {
  req.validationErrors = errors;

  if (errors.length > 0) {
    return res.status(400).json({ errors });
  } else {
    return next();
  }
}

// Check deposit metadata against the canonical track, discipline, and category lists.
function validatePaperDeposit(req, res, next) {
  const errors = [];
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    errors.push('A paper deposit form is required.');
    return finishValidation(req, res, next, errors);
  }

  if (typeof body.title !== 'string' || body.title.trim() === '') {
    errors.push('A paper title is required.');
  } else if (body.title.trim().length > 200) {
    errors.push('The paper title must be 200 characters or fewer.');
  }

  if (typeof body.abstract !== 'string') {
    errors.push('An abstract is required.');
  } else if (body.abstract.trim() === '') {
    errors.push('An abstract is required.');
  }

  if (body.track === 'academic') {
    if (!ACADEMIC_SUBJECTS.includes(body.discipline)) {
      errors.push('Choose a discipline from the academic subject list.');
    }
  } else if (body.track === 'olympiad') {
    const knownOlympiad = INTERNATIONAL_OLYMPIADS.some((event) => {
      return event.code === body.discipline;
    });

    if (!knownOlympiad) {
      errors.push('Choose a discipline from the international Olympiad list.');
    }
  } else {
    errors.push('Track must be academic or olympiad.');
  }

  if (!Object.prototype.hasOwnProperty.call(MATERIAL_CATEGORIES, body.category)) {
    errors.push('Choose a valid material category.');
  }

  if (body.body_markdown !== undefined && typeof body.body_markdown !== 'string') {
    errors.push('Manuscript content must be text.');
  }

  normalizeAnonymousFlag(body, errors);
  return finishValidation(req, res, next, errors);
}

// Validate the review verdict, rubric scores, feedback, and public anonymity choice.
function validatePeerReview(req, res, next) {
  const errors = [];
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    errors.push('A peer-review form is required.');
    return finishValidation(req, res, next, errors);
  }

  if (body.verdict === 'positive') {
    if (typeof body.feedback_markdown !== 'string' || body.feedback_markdown.trim() === '') {
      errors.push('Written feedback is required for a positive review.');
    }
  } else if (body.verdict === 'needs_revision') {
    if (typeof body.feedback_markdown !== 'string' || body.feedback_markdown.trim() === '') {
      errors.push('Written feedback is required for a revision request.');
    }
  } else {
    errors.push('Verdict must be positive or needs_revision.');
  }

  if (!isIntegerInRange(body.rubric_accuracy, 1, 5)) {
    errors.push('Accuracy must be an integer from 1 to 5.');
  }

  if (!isIntegerInRange(body.rubric_clarity, 1, 5)) {
    errors.push('Clarity must be an integer from 1 to 5.');
  }

  normalizeAnonymousFlag(body, errors);
  return finishValidation(req, res, next, errors);
}

// Validate the optional Markdown body on revisions; controllers require a file or body.
function validatePaperRevision(req, res, next) {
  const errors = [];
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    errors.push('A paper revision form is required.');
    return finishValidation(req, res, next, errors);
  }

  if (body.body_markdown !== undefined && typeof body.body_markdown !== 'string') {
    errors.push('Revised manuscript content must be text.');
  } else if (typeof body.body_markdown === 'string' && body.body_markdown.length > 1000000) {
    errors.push('Revised manuscript content must be 1,000,000 characters or fewer.');
  }

  return finishValidation(req, res, next, errors);
}

// Validate panel organization, rubric values, and decision; accreditation consensus
// is enforced by the panel controller, not inferred from untrusted form fields here.
function validatePanelEvaluation(req, res, next) {
  const errors = [];
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    errors.push('A panel-accreditation form is required.');
    return finishValidation(req, res, next, errors);
  }

  if (typeof body.org_affiliation !== 'string' || body.org_affiliation.trim() === '') {
    errors.push('Choose an organization affiliation for this evaluation.');
  } else if (body.org_affiliation.trim().length > 80) {
    errors.push('Organization affiliation must be 80 characters or fewer.');
  }

  if (!isIntegerInRange(body.score_rigor, 1, 5)) {
    errors.push('Rigor must be an integer from 1 to 5.');
  }

  if (!isIntegerInRange(body.score_clarity, 1, 5)) {
    errors.push('Clarity must be an integer from 1 to 5.');
  }

  if (!isIntegerInRange(body.score_originality, 1, 5)) {
    errors.push('Originality must be an integer from 1 to 5.');
  }

  if (body.decision === 'qualified') {
    // The panel controller still checks community consensus before accreditation.
    if (body.remarks !== undefined && typeof body.remarks !== 'string') {
      errors.push('Panel remarks must be text.');
    }
  } else if (body.decision === 'needs_revision') {
    if (typeof body.remarks !== 'string' || body.remarks.trim() === '') {
      errors.push('Panel remarks are required when requesting a revision.');
    }
  } else {
    errors.push('Decision must award accreditation or request revision.');
  }

  if (typeof body.remarks === 'string' && body.remarks.length > 5000) {
    errors.push('Panel remarks must be 5000 characters or fewer.');
  }

  return finishValidation(req, res, next, errors);
}

// Determine whether a post targets a thread or paper, including common mounted
// route parameter names, without trusting a client-supplied target combination.
function getCommentTargets(req, body) {
  const params = req.params || {};
  const routePath = `${req.baseUrl || ''}${req.path || ''}`;
  let threadId = body.thread_id;
  let paperId = body.paper_id;

  if (threadId === undefined && params.threadId !== undefined) {
    threadId = params.threadId;
  }

  if (paperId === undefined && params.paperId !== undefined) {
    paperId = params.paperId;
  }

  if (routePath.startsWith('/forum') && threadId === undefined && params.id !== undefined) {
    threadId = params.id;
  } else if (routePath.startsWith('/papers') &&
             paperId === undefined && params.id !== undefined) {
    paperId = params.id;
  }

  const isComment = body.type === 'comment' ||
    routePath.includes('/comments') ||
    threadId !== undefined ||
    paperId !== undefined;

  return { isComment, threadId, paperId };
}

// Validate either a standalone forum thread or a comment attached to exactly one
// existing paper/thread route; controllers remain responsible for target existence.
function validateThreadOrComment(req, res, next) {
  const errors = [];
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    errors.push('A thread or comment form is required.');
    return finishValidation(req, res, next, errors);
  }

  const targets = getCommentTargets(req, body);

  if (targets.isComment) {
    const hasThreadId = targets.threadId !== undefined &&
      targets.threadId !== null && targets.threadId !== '';
    const hasPaperId = targets.paperId !== undefined &&
      targets.paperId !== null && targets.paperId !== '';

    if (hasThreadId === hasPaperId) {
      errors.push('A comment must target exactly one thread or paper.');
    } else if (hasThreadId && !isIntegerInRange(targets.threadId, 1, Number.MAX_SAFE_INTEGER)) {
      errors.push('Thread ID must be a positive integer.');
    } else if (hasPaperId && !isIntegerInRange(targets.paperId, 1, Number.MAX_SAFE_INTEGER)) {
      errors.push('Paper ID must be a positive integer.');
    }

    if (typeof body.body_markdown !== 'string' || body.body_markdown.trim() === '') {
      errors.push('Comment text is required.');
    }
  } else {
    if (typeof body.title !== 'string' || body.title.trim() === '') {
      errors.push('A problem-thread title is required.');
    } else if (body.title.trim().length > 200) {
      errors.push('The problem-thread title must be 200 characters or fewer.');
    }

    if (typeof body.body_markdown !== 'string' || body.body_markdown.trim() === '') {
      errors.push('Problem-thread content is required.');
    }

    const knownAcademicSubject = ACADEMIC_SUBJECTS.includes(body.discipline);
    const knownOlympiad = INTERNATIONAL_OLYMPIADS.some((event) => {
      return event.code === body.discipline;
    });

    if (!knownAcademicSubject && !knownOlympiad) {
      errors.push('Choose a canonical academic subject or Olympiad discipline.');
    }
  }

  normalizeAnonymousFlag(body, errors);
  return finishValidation(req, res, next, errors);
}

// Export Express middleware by task so routes can apply only the relevant checks.
module.exports = {
  validatePaperDeposit,
  validatePeerReview,
  validatePaperRevision,
  validatePanelEvaluation,
  validateThreadOrComment
};
