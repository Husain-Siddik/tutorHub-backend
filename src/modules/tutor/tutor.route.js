const express = require("express");
const tutorController = require("./tutor.controller");

const { authenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

const router = express.Router();

// Public Tutor Listing
router.get("/", tutorController.getTutors);

// Public / Student-accessible Tutor Busy Slots
router.get("/:tutorId/busy-slots", tutorController.getTutorBusySlots);

// Private Tutor Routes
router.use(authenticate, authorize("TUTOR"));

// Create Tutor Profile
router.post("/profile", tutorController.createTutorProfile);

// Get Own Tutor Profile
router.get("/profile", tutorController.getMyTutorProfile);

// Update Tutor Profile
router.patch("/profile", tutorController.updateTutorProfile);


// Add Subject to Tutor
router.post("/subjects", tutorController.addTutorSubject);

// Remove Subject from Tutor
router.delete(
    "/subjects/:subjectId",
    tutorController.removeTutorSubject
);


// Get Tutor Subjects
router.get("/subjects", tutorController.getMyTutorSubjects);


// Create Tutor Availability
router.post(
    "/availability",
    tutorController.createAvailability
);

// Get Tutor Availabilities
router.get(
    "/availability",
    tutorController.getMyAvailabilities
);

// Update Availability
router.patch(
    "/availability/:availabilityId",
    tutorController.updateAvailability
);

// Delete Availability
router.delete(
    "/availability/:availabilityId",
    tutorController.deleteAvailability
);


module.exports = router;