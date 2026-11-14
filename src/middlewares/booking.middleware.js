
const prisma = require("../config/db");

const authorizeBookingAccess = async (req, res, next) => {
    try {
        // Check authentication
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: "Authentication required",
            });
        }

        // Admin can access all bookings
        if (req.user.role === "ADMIN") {
            return next();
        }

        // Get booking ID from URL
        const bookingId = req.params.bookingId;

        if (!bookingId) {
            return res.status(400).json({
                success: false,
                message: "Booking ID is required",
            });
        }

        // Find booking
        const booking = await prisma.booking.findUnique({
            where: {
                id: bookingId,
            },
            select: {
                id: true,
                studentId: true,
                tutorId: true,
            },
        });

        // Check booking existence
        if (!booking) {
            return res.status(404).json({
                success: false,
                message: "Booking not found",
            });
        }

        // Check ownership based on role
        const hasAccess =
            (req.user.role === "STUDENT" &&
                booking.studentId === req.user.id) ||
            (req.user.role === "TUTOR" &&
                booking.tutorId === req.user.id);

        if (!hasAccess) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to access this booking",
            });
        }

        // Attach booking to request
        req.booking = booking;

        next();

    } catch (error) {
        next(error);
    }
};

module.exports = {
    authorizeBookingAccess,
};
