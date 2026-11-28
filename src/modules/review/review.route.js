const express = require("express");
const reviewController = require("./review.controller");
const { authenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

const router = express.Router();

// Specific authenticated routes
// 1. Student creates a review
router.post(
    "/",
    authenticate,
    authorize("STUDENT"),
    reviewController.createReview
);

// 2. Student views own submitted reviews
router.get(
    "/my",
    authenticate,
    authorize("STUDENT"),
    reviewController.getMyReviews
);

// 3. Tutor views reviews received
router.get(
    "/received",
    authenticate,
    authorize("TUTOR"),
    reviewController.getReceivedReviews
);

// 4. Public tutor review listing (accessible without authentication)
router.get(
    "/tutor/:tutorId",
    reviewController.getTutorReviews
);

module.exports = router;
