const bookingService = require("./booking.service");
const {
    createBookingSchema,
    cancelBookingSchema,
    acceptBookingSchema,
    bookingQuerySchema,
    bookingIdSchema,
} = require("./booking.validation");

// 1. Create a booking request (STUDENT only)
const createBooking = async (req, res, next) => {
    try {
        const validatedData = createBookingSchema.parse(req.body);
        const booking = await bookingService.createBooking(
            req.user.id,
            validatedData
        );

        return res.status(201).json({
            success: true,
            message: "Booking request created successfully",
            data: booking,
        });
    } catch (error) {
        next(error);
    }
};

// 2. Get student's booking history
const getStudentBookings = async (req, res, next) => {
    try {
        const validatedQuery = bookingQuerySchema.parse(req.query);
        const result = await bookingService.getStudentBookings(
            req.user.id,
            validatedQuery
        );

        return res.status(200).json({
            success: true,
            message: "Student bookings retrieved successfully",
            data: result.bookings,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 3. Get tutor's bookings
const getTutorBookings = async (req, res, next) => {
    try {
        const validatedQuery = bookingQuerySchema.parse(req.query);
        const result = await bookingService.getTutorBookings(
            req.user.id,
            validatedQuery
        );

        return res.status(200).json({
            success: true,
            message: "Tutor bookings retrieved successfully",
            data: result.bookings,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 4. Get booking by ID
const getBookingById = async (req, res, next) => {
    try {
        const { bookingId } = bookingIdSchema.parse(req.params);
        const booking = await bookingService.getBookingById(
            req.user.id,
            req.user.role,
            bookingId
        );

        return res.status(200).json({
            success: true,
            message: "Booking retrieved successfully",
            data: booking,
        });
    } catch (error) {
        next(error);
    }
};

// 5. Accept booking (TUTOR only)
const acceptBooking = async (req, res, next) => {
    try {
        const { bookingId } = bookingIdSchema.parse(req.params);
        const validatedBody = req.body && Object.keys(req.body).length > 0
            ? acceptBookingSchema.parse(req.body)
            : {};

        const booking = await bookingService.acceptBooking(
            req.user.id,
            bookingId,
            validatedBody
        );

        return res.status(200).json({
            success: true,
            message: "Booking accepted successfully",
            data: booking,
        });
    } catch (error) {
        next(error);
    }
};

// 6. Reject booking (TUTOR only)
const rejectBooking = async (req, res, next) => {
    try {
        const { bookingId } = bookingIdSchema.parse(req.params);
        const booking = await bookingService.rejectBooking(
            req.user.id,
            bookingId
        );

        return res.status(200).json({
            success: true,
            message: "Booking rejected successfully",
            data: booking,
        });
    } catch (error) {
        next(error);
    }
};

// 7. Cancel booking (STUDENT, TUTOR, or ADMIN)
const cancelBooking = async (req, res, next) => {
    try {
        const { bookingId } = bookingIdSchema.parse(req.params);
        const validatedBody = cancelBookingSchema.parse(req.body);

        const booking = await bookingService.cancelBooking(
            req.user.id,
            req.user.role,
            bookingId,
            validatedBody.cancellationReason
        );

        return res.status(200).json({
            success: true,
            message: "Booking cancelled successfully",
            data: booking,
        });
    } catch (error) {
        next(error);
    }
};

// 8. Complete booking (TUTOR or ADMIN)
const completeBooking = async (req, res, next) => {
    try {
        const { bookingId } = bookingIdSchema.parse(req.params);
        const booking = await bookingService.completeBooking(
            req.user.id,
            req.user.role,
            bookingId
        );

        return res.status(200).json({
            success: true,
            message: "Booking marked as completed successfully",
            data: booking,
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    createBooking,
    getStudentBookings,
    getTutorBookings,
    getBookingById,
    acceptBooking,
    rejectBooking,
    cancelBooking,
    completeBooking,
};
