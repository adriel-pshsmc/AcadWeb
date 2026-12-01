'use strict';

// Path helpers define the allowed extension/MIME pairs for each upload field.
const path = require('node:path');
const express = require('express');
const multer = require('multer');
// Top of routes/papers.js: include validateThreadOrComment from middleware/validate.
const {
  validatePaperDeposit,
  validatePaperRevision,
  validatePeerReview,
  validateThreadOrComment
} = require('../middleware/validate');
const paperController = require('../controllers/paperController');

// Keep upload formats fixed and cap the full multipart payload for serverless requests.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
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
  },
  image_files: {
    directory: 'paper-images',
    types: {
      '.jpg': ['image/jpeg'],
      '.jpeg': ['image/jpeg'],
      '.png': ['image/png'],
      '.webp': ['image/webp']
    }
  }
};

// Keep accepted file buffers in memory until the controller uploads them to Blob.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 67,
    fields: 20,
    parts: 88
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
    { name: 'thumbnail_file', maxCount: 1 },
    { name: 'image_files', maxCount: 64 }
  ])(req, res, function (error) {
    if (!error) {
      const totalBytes = Object.values(req.files || {}).flat()
        .reduce((total, file) => total + file.size, 0);
      if (totalBytes > MAX_UPLOAD_BYTES) {
        res.status(413).json({ error: 'All uploaded files together must be 4 MB or smaller.' });
        return;
      }
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      const imageCountLimit = error.code === 'LIMIT_FILE_COUNT' ||
        (error.code === 'LIMIT_UNEXPECTED_FILE' && error.field === 'image_files');
      const status = error.code === 'LIMIT_FILE_SIZE' || imageCountLimit ? 413 : 400;
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Each uploaded file must be 4 MB or smaller.'
        : imageCountLimit
          ? 'Attach no more than 64 images to one deposit or revision.'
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

// Declare the full public URLs in one router so app.js can mount the papers feature once.
const router = express.Router();
router.get('/compose', paperController.showCompose);
router.post(
  '/papers',
  requireAuthenticatedUser,
  acceptPaperFiles,
  validatePaperDeposit,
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
  validatePaperRevision,
  paperController.revisePaper
);
// Add below the existing /papers/:id/revise route in routes/papers.js:
router.post(
  '/papers/:id/comments',
  requireAuthenticatedUser,
  validateThreadOrComment,
  paperController.createPaperComment
);
router.post(
  '/papers/:id/comments/:commentId/delete',
  requireAuthenticatedUser,
  paperController.deletePaperComment
);
router.post(
  '/papers/:id/delete',
  requireAuthenticatedUser,
  paperController.deletePaper
);

// Export the route module for the Express app and isolated integration tests.
module.exports = router;

