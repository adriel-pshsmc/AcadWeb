'use strict';

// Core modules define per-field upload policy and allocate unguessable filenames.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const multer = require('multer');
const {
  validatePaperDeposit,
  validatePaperRevision,
  validatePeerReview
} = require('../middleware/validate');
const paperController = require('../controllers/paperController');

// Keep upload directories and accepted MIME/extension pairs fixed by form field.
const uploadRoot = path.resolve(__dirname, '..', 'uploads');
const uploadPolicies = {
  document_file: {
    directory: 'docs',
    types: {
      '.pdf': ['application/pdf'],
      '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      '.md': ['text/markdown', 'text/plain'],
      '.txt': ['text/plain']
    }
  },
  media_file: {
    directory: 'media',
    types: {
      '.mp4': ['video/mp4'],
      '.webm': ['video/webm'],
      '.mp3': ['audio/mpeg', 'audio/mp3'],
      '.wav': ['audio/wav', 'audio/x-wav']
    }
  },
  thumbnail_file: {
    directory: 'thumbnails',
    types: {
      '.jpg': ['image/jpeg'],
      '.jpeg': ['image/jpeg'],
      '.png': ['image/png'],
      '.webp': ['image/webp']
    }
  }
};

// Ensure Multer's fixed destinations exist before a request can write to them.
Object.values(uploadPolicies).forEach(function (policy) {
  fs.mkdirSync(path.join(uploadRoot, policy.directory), { recursive: true });
});

// Store only randomized names and retain the validated extension for static delivery.
const storage = multer.diskStorage({
  destination(req, file, callback) {
    const policy = uploadPolicies[file.fieldname];
    if (!policy) {
      callback(new Error('Unexpected upload field.'));
      return;
    }
    callback(null, path.join(uploadRoot, policy.directory));
  },
  filename(req, file, callback) {
    callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
  }
});

// Accept only the configured field, extension, and declared MIME type combinations.
const upload = multer({
  storage,
  limits: {
    fileSize: 250 * 1024 * 1024,
    files: 3,
    fields: 20,
    parts: 24
  },
  fileFilter(req, file, callback) {
    const policy = uploadPolicies[file.fieldname];
    const extension = path.extname(file.originalname).toLowerCase();
    const acceptedMimes = policy && policy.types[extension];
    const mimeType = file.mimetype.toLowerCase();

    if (!acceptedMimes || !acceptedMimes.includes(mimeType)) {
      const error = new Error('File type does not match an allowed upload format.');
      error.code = 'UNSUPPORTED_FILE_TYPE';
      callback(error);
      return;
    }
    callback(null, true);
  }
});

// Parse only the three known upload fields and return controlled client errors.
function acceptPaperFiles(req, res, next) {
  upload.fields([
    { name: 'document_file', maxCount: 1 },
    { name: 'media_file', maxCount: 1 },
    { name: 'thumbnail_file', maxCount: 1 }
  ])(req, res, function (error) {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Each uploaded file must be 250 MB or smaller.'
        : 'The upload contains an invalid or unexpected file field.';
      res.status(status).json({ error: message });
      return;
    }

    if (error.code === 'UNSUPPORTED_FILE_TYPE') {
      res.status(400).json({ error: error.message });
      return;
    }

    next(error);
  });
}

// Require a valid session user before accepting uploads or review submissions.
function requireAuthenticatedUser(req, res, next) {
  const user = req.session && req.session.user;
  if (!user || !Number.isSafeInteger(user.id) || user.id < 1) {
    res.redirect('/auth/login');
    return;
  }
  next();
}

// Remove files Multer already stored when the following manual validator rejects metadata.
function validateAndDiscardFiles(validator) {
  return function (req, res, next) {
    validator(req, res, next);
    if (req.validationErrors && req.validationErrors.length > 0) {
      paperController.discardUploadedFiles(req.files);
    }
  };
}

// Declare the full public URLs in one router so app.js can mount the papers feature once.
const router = express.Router();
router.get('/compose', paperController.showCompose);
router.post(
  '/papers',
  requireAuthenticatedUser,
  acceptPaperFiles,
  validateAndDiscardFiles(validatePaperDeposit),
  paperController.createPaper
);
router.get('/papers/:id', paperController.showPaper);
router.post(
  '/papers/:id/peer-review',
  requireAuthenticatedUser,
  validatePeerReview,
  paperController.submitPeerReview
);
router.post(
  '/papers/:id/revise',
  requireAuthenticatedUser,
  acceptPaperFiles,
  validateAndDiscardFiles(validatePaperRevision),
  paperController.revisePaper
);

// Export the route module for the Express app and isolated integration tests.
module.exports = router;
