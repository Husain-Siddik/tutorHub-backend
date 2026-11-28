const express = require("express");
const bookingController = require("./booking.controller");
const { authenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

const router = express.Router();

// All booking endpoints require authentication
router.use(authenticate);

// Student creates a booking request
router.post("/", authorize("STUDENT"), bookingController.createBooking);

// Student views own booking history
router.get("/student", authorize("STUDENT"), bookingController.getStudentBookings);

// Tutor views incoming/assigned bookings
router.get("/tutor", authorize("TUTOR"), bookingController.getTutorBookings);

// View single booking details (Owner student, Owner tutor, or Admin)
router.get("/:bookingId", bookingController.getBookingById);

// Tutor accepts a pending booking
router.patch(
    "/:bookingId/accept",
    authorize("TUTOR"),
    bookingController.acceptBooking
);

// Tutor rejects a pending booking
router.patch(
    "/:bookingId/reject",
    authorize("TUTOR"),
    bookingController.rejectBooking
);

// Cancel a booking (Owner student, Owner tutor, or Admin)
router.patch("/:bookingId/cancel", bookingController.cancelBooking);

// Mark an accepted booking as completed (Owner tutor or Admin)
router.patch(
    "/:bookingId/complete",
    authorize("TUTOR", "ADMIN"),
    bookingController.completeBooking
);

module.exports = router;
