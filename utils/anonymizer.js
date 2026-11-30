'use strict';

// Reuse the established cryptographic alias generator so all anonymous content
// keeps one public label format.
const { createAnonymousAlias } = require('./anonymous');

// Generate the public alias without accepting or encoding private identity data.
function generateAnonAlias() {
  return createAnonymousAlias();
}

// Return a presentation-safe copy and preserve private owner IDs only for
// non-anonymous records; reviewer_id is the peer-review equivalent of author_id.
function sanitizePublicAuthor(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return record;
  }

  const sanitizedRecord = { ...record };
  if (record.is_anonymous === 1) {
    delete sanitizedRecord.author_id;
    delete sanitizedRecord.reviewer_id;
    delete sanitizedRecord.username;
    delete sanitizedRecord.display_name;
  }

  return sanitizedRecord;
}

// Export the alias and record sanitizer for authentication and public views.
module.exports = {
  generateAnonAlias,
  sanitizePublicAuthor
};
