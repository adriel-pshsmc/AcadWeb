'use strict';

// Express routes combine authentication, manual validation, and forum controllers.
const express = require('express');
const multer = require('multer');
const path = require('node:path');
const { validateThreadOrComment } = require('../middleware/validate');
const forumController = require('../controllers/forumController');

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_COUNT = 64;
const IMAGE_TYPES = {
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.webp': ['image/webp']
};
const uploadImages = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: MAX_IMAGE_COUNT,
    fields: 10,
    parts: MAX_IMAGE_COUNT + 16
  },
  fileFilter(req, file, callback) {
    const extension = path.extname(file.originalname).toLowerCase();
    const acceptedMimes = IMAGE_TYPES[extension];
    if (!acceptedMimes || !acceptedMimes.includes(file.mimetype.toLowerCase())) {
      const error = new Error('Only JPEG, PNG, and WebP images are accepted.');
      error.code = 'UNSUPPORTED_IMAGE_TYPE';
      callback(error);
      return;
    }
    callback(null, true);
  }
});

function acceptForumImages(req, res, next) {
  uploadImages.array('image_files', MAX_IMAGE_COUNT)(req, res, function (error) {
    if (!error) {
      const totalBytes = (req.files || []).reduce((total, file) => total + file.size, 0);
      if (totalBytes > MAX_UPLOAD_BYTES) {
        res.status(413).json({ error: 'All uploaded images together must be 4 MB or smaller.' });
        return;
      }
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      const imageCountLimit = error.code === 'LIMIT_FILE_COUNT' ||
        (error.code === 'LIMIT_UNEXPECTED_FILE' && error.field === 'image_files');
      const status = error.code === 'LIMIT_FILE_SIZE' || imageCountLimit
        ? 413
        : 400;
      const message = imageCountLimit
        ? 'Attach no more than 64 images to one post.'
        : error.code === 'LIMIT_FILE_SIZE'
          ? 'Each image must be 4 MB or smaller.'
          : 'The upload contains an invalid or unexpected file field.';
      res.status(status).json({ error: message });
      return;
    }
    if (error.code === 'UNSUPPORTED_IMAGE_TYPE') {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  });
}

// Public directory/detail reads are separate from authenticated contribution actions.
const router = express.Router();
router.get('/', forumController.showForum);
router.post(
  '/',
  forumController.requireAuthenticatedUser,
  acceptForumImages,
  validateThreadOrComment,
  forumController.createThread
);
router.get('/:id', forumController.showThread);
router.post(
  '/:id/comments',
  forumController.requireAuthenticatedUser,
  acceptForumImages,
  validateThreadOrComment,
  forumController.createComment
);
router.post(
  '/:id/comments/:commentId/verify-solution',
  forumController.requireAuthenticatedUser,
  forumController.markVerifiedSolution
);
router.post(
  '/:id/delete',
  forumController.requireAuthenticatedUser,
  forumController.deleteThread
);
router.post(
  '/:id/comments/:commentId/delete',
  forumController.requireAuthenticatedUser,
  forumController.deleteComment
);

// Export the feature router for app.js.
module.exports = router;
