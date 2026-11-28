const prisma = require("../../config/db");

/**
 * 1. Create a Review (STUDENT only)
 * Enforces booking ownership, COMPLETED status, and relies on DB unique constraints
 * (bookingId unique & studentId_tutorId compound unique) to prevent duplicates.
 */
const createReview = async (studentId, reviewData) => {
    const { bookingId, rating, comment } = reviewData;

    // Fetch booking with only required verification fields
    const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            status: true,
        },
    });

    if (!booking) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    // Verify booking belongs to the authenticated student
    if (booking.studentId !== studentId) {
        const error = new Error("You are not authorized to review this booking");
        error.statusCode = 403;
        throw error;
    }

    // Verify booking has been completed
    if (booking.status !== "COMPLETED") {
        const error = new Error("Only completed bookings can be reviewed");
        error.statusCode = 400;
        throw error;
    }

    // Create review; DB constraints prevent duplicates (P2002 -> 409 handled globally)
    const review = await prisma.review.create({
        data: {
            bookingId,
            studentId,
            tutorId: booking.tutorId,
            rating,
            comment: comment || null,
        },
        select: {
            id: true,
            bookingId: true,
            studentId: true,
            tutorId: true,
            rating: true,
            comment: true,
            createdAt: true,
            student: {
                select: {
                    id: true,
                    name: true,
                    profileImage: true,
                },
            },
            tutor: {
                select: {
                    id: true,
                    name: true,
                    profileImage: true,
                },
            },
            booking: {
                select: {
                    id: true,
                    startsAt: true,
                    endsAt: true,
                    status: true,
                },
            },
        },
    });

    return review;
};

/**
 * 2. Get Student's Submitted Reviews (STUDENT only)
 */
const getMyReviews = async (studentId, query) => {
    const { page, limit } = query;
    const skip = (page - 1) * limit;

    const where = {
        studentId,
        deletedAt: null,
    };

    const [total, reviews] = await Promise.all([
        prisma.review.count({ where }),
        prisma.review.findMany({
            where,
            select: {
                id: true,
                bookingId: true,
                rating: true,
                comment: true,
                createdAt: true,
                tutor: {
                    select: {
                        id: true,
                        name: true,
                        profileImage: true,
                    },
                },
                booking: {
                    select: {
                        id: true,
                        startsAt: true,
                        endsAt: true,
                        status: true,
                    },
                },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: limit,
        }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
        reviews,
        pagination: {
            total,
            page,
            limit,
            totalPages,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1,
        },
    };
};

/**
 * 3. Get Received Reviews (TUTOR only)
 */
const getReceivedReviews = async (tutorUserId, query) => {
    const { page, limit } = query;
    const skip = (page - 1) * limit;

    const where = {
        tutorId: tutorUserId,
        deletedAt: null,
    };

    const [total, reviews] = await Promise.all([
        prisma.review.count({ where }),
        prisma.review.findMany({
            where,
            select: {
                id: true,
                bookingId: true,
                rating: true,
                comment: true,
                createdAt: true,
                student: {
                    select: {
                        id: true,
                        name: true,
                        profileImage: true,
                    },
                },
                booking: {
                    select: {
                        id: true,
                        startsAt: true,
                        endsAt: true,
                        status: true,
                    },
                },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: limit,
        }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
        reviews,
        pagination: {
            total,
            page,
            limit,
            totalPages,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1,
        },
    };
};

/**
 * 4. Get Public Tutor Reviews
 */
const getTutorReviews = async (tutorId, query) => {
    // Verify tutor exists, is active, and has TUTOR role
    const tutorUser = await prisma.user.findUnique({
        where: { id: tutorId },
        select: {
            id: true,
            role: true,
            isActive: true,
        },
    });

    if (!tutorUser || tutorUser.role !== "TUTOR" || !tutorUser.isActive) {
        const error = new Error("Tutor not found");
        error.statusCode = 404;
        throw error;
    }

    const { page, limit } = query;
    const skip = (page - 1) * limit;

    const where = {
        tutorId,
        deletedAt: null,
    };

    const [total, reviews] = await Promise.all([
        prisma.review.count({ where }),
        prisma.review.findMany({
            where,
            select: {
                id: true,
                bookingId: true,
                rating: true,
                comment: true,
                createdAt: true,
                student: {
                    select: {
                        id: true,
                        name: true,
                        profileImage: true,
                    },
                },
                booking: {
                    select: {
                        id: true,
                        startsAt: true,
                        endsAt: true,
                        status: true,
                    },
                },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: limit,
        }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
        reviews,
        pagination: {
            total,
            page,
            limit,
            totalPages,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1,
        },
    };
};

module.exports = {
    createReview,
    getMyReviews,
    getReceivedReviews,
    getTutorReviews,
};
