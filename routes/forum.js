'use strict';

// Express routes combine authentication, manual validation, and forum controllers.
const express = require('express');
const { validateThreadOrComment } = require('../middleware/validate');
const forumController = require('../controllers/forumController');

// Public directory/detail reads are separate from authenticated contribution actions.
const router = express.Router();
router.get('/', forumController.showForum);
router.post(
  '/',
  forumController.requireAuthenticatedUser,
  validateThreadOrComment,
  forumController.createThread
);
router.get('/:id', forumController.showThread);
router.post(
  '/:id/comments',
  forumController.requireAuthenticatedUser,
  validateThreadOrComment,
  forumController.createComment
);
router.post(
  '/:id/comments/:commentId/verify-solution',
  forumController.requireAuthenticatedUser,
  forumController.markVerifiedSolution
);

// Export the feature router for app.js.
module.exports = router;
