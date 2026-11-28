const express = require("express");
const subjectController = require("./subject.controller");

const { authenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

const router = express.Router();

// Public Routes
router.get("/", subjectController.getAllSubjects);

// Admin Only Routes
router.post(
    "/",
    authenticate,
    authorize("ADMIN"),
    subjectController.createSubject
);

// Update Subject (Admin Only)
router.patch(
    "/:subjectId",
    authenticate,
    authorize("ADMIN"),
    subjectController.updateSubject
);


// Delete Subject (Admin Only)
router.delete(
    "/:subjectId",
    authenticate,
    authorize("ADMIN"),
    subjectController.deleteSubject
);

module.exports = router;