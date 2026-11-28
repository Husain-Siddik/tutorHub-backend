const { Prisma } = require("@prisma/client");
const prisma = require("../../config/db");
const {
    formatBooking,
    formatBookingList,
    calculateTotalCoins,
    validateAvailabilityAndMidnight,
} = require("./booking.utils");
const {
    holdBookingCoins,
    releaseBookingCoins,
    captureAndDistributeBookingCoins,
} = require("../wallet/wallet.internal");

/**
 * 1. Create a new Booking Request (STUDENT only)
 * Follows Level 1 Parent User row locking (deterministic sorted order).
 * All tutor verification, availability, schedule checks, and coin calculations
 * are executed inside the transaction under the secured locks using fresh data.
 */
const createBooking = async (studentId, bookingData) => {
    const { tutorId, subjectId, startsAt, endsAt } = bookingData;

    // Guard: Prevent self-booking
    if (studentId === tutorId) {
        const error = new Error("You cannot book a session with yourself");
        error.statusCode = 400;
        throw error;
    }

    const startDate = new Date(startsAt);
    const endDate = new Date(endsAt);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
        const error = new Error("Invalid start or end date");
        error.statusCode = 400;
        throw error;
    }

    if (startDate <= new Date()) {
        const error = new Error("Booking start time must be in the future");
        error.statusCode = 400;
        throw error;
    }

    if (endDate <= startDate) {
        const error = new Error("Booking end time must be later than start time");
        error.statusCode = 400;
        throw error;
    }

    // Exact minute boundary validation: startsAt and endsAt must have zero seconds and zero milliseconds
    if (startDate.getTime() % 60000 !== 0 || endDate.getTime() % 60000 !== 0) {
        const error = new Error(
            "Booking start and end times must be aligned to an exact minute (zero seconds and zero milliseconds)"
        );
        error.statusCode = 400;
        throw error;
    }

    // Exact duration validation (no silent rounding)
    const durationMs = endDate.getTime() - startDate.getTime();
    if (durationMs % 60000 !== 0) {
        const error = new Error(
            "Booking duration must be an exact number of minutes (no seconds or fractional minutes)"
        );
        error.statusCode = 400;
        throw error;
    }

    const durationMinutes = durationMs / 60000;
    if (durationMinutes < 15 || durationMinutes > 360) {
        const error = new Error(
            "Booking duration must be between 15 and 360 minutes (6 hours)"
        );
        error.statusCode = 400;
        throw error;
    }

    // Atomic transaction with Level 1 Parent User Row Locking
    const booking = await prisma.$transaction(async (tx) => {
        // Step 1: Level 1 Lock - Parent User rows in deterministic sorted order
        const [firstUserId, secondUserId] = [studentId, tutorId].sort();

        await tx.$queryRaw`
            SELECT id FROM "users" 
            WHERE id IN (${firstUserId}::uuid, ${secondUserId}::uuid)
            ORDER BY id ASC 
            FOR UPDATE;
        `;

        // Step 2: Fetch fresh Student and Tutor data under the acquired locks
        const studentUser = await tx.user.findUnique({
            where: { id: studentId },
            select: {
                id: true,
                role: true,
                isActive: true,
            },
        });

        if (!studentUser || studentUser.role !== "STUDENT" || !studentUser.isActive) {
            const error = new Error("Student account not found or is inactive");
            error.statusCode = 403;
            throw error;
        }

        const tutorUser = await tx.user.findUnique({
            where: { id: tutorId },
            select: {
                id: true,
                role: true,
                isActive: true,
                tutorProfile: {
                    select: {
                        id: true,
                        hourlyRateCoins: true,
                        subjects: {
                            select: {
                                subjectId: true,
                            },
                        },
                        availabilities: {
                            where: { isActive: true },
                            select: {
                                id: true,
                                dayOfWeek: true,
                                startTime: true,
                                endTime: true,
                                timezone: true,
                                isActive: true,
                            },
                        },
                    },
                },
            },
        });

        if (!tutorUser || tutorUser.role !== "TUTOR" || !tutorUser.isActive) {
            const error = new Error("Tutor not found or account is not active");
            error.statusCode = 404;
            throw error;
        }

        const tutorProfile = tutorUser.tutorProfile;
        if (!tutorProfile) {
            const error = new Error("Tutor has not created a profile yet");
            error.statusCode = 400;
            throw error;
        }

        // Step 3: Validate Subject belongs to Tutor
        const teachesSubject = tutorProfile.subjects.some(
            (ts) => ts.subjectId === subjectId
        );

        if (!teachesSubject) {
            const error = new Error("Selected subject is not taught by this tutor");
            error.statusCode = 400;
            throw error;
        }

        // Step 4: Validate Tutor Availability Timezone Consistency & Schedule
        const activeAvailabilities = tutorProfile.availabilities;
        if (!activeAvailabilities || activeAvailabilities.length === 0) {
            const error = new Error(
                "The tutor has not set up any active availability schedules"
            );
            error.statusCode = 400;
            throw error;
        }

        // Verify all active availability slots use the exact same timezone
        const timezones = new Set(
            activeAvailabilities.map((slot) => slot.timezone)
        );

        if (timezones.size > 1) {
            const error = new Error(
                `Tutor availability schedule has inconsistent timezones (${Array.from(
                    timezones
                ).join(
                    ", "
                )}). All active availability slots must use the same timezone.`
            );
            error.statusCode = 400;
            throw error;
        }

        const commonTimezone = activeAvailabilities[0].timezone || "Asia/Dhaka";

        validateAvailabilityAndMidnight(
            activeAvailabilities,
            startDate,
            endDate,
            commonTimezone
        );

        // Step 5: Check schedule conflicts under the locks
        // Check tutor overlapping PENDING and ACCEPTED bookings
        const tutorConflict = await tx.booking.findFirst({
            where: {
                tutorId,
                status: { in: ["PENDING", "ACCEPTED"] },
                startsAt: { lt: endDate },
                endsAt: { gt: startDate },
            },
        });

        if (tutorConflict) {
            const error = new Error(
                tutorConflict.status === "ACCEPTED"
                    ? "Tutor already has an accepted booking during this time slot"
                    : "Tutor already has a pending booking request during this time slot"
            );
            error.statusCode = 409;
            throw error;
        }

        // Check student overlapping ACCEPTED bookings (with any tutor)
        const studentAcceptedConflict = await tx.booking.findFirst({
            where: {
                studentId,
                status: "ACCEPTED",
                startsAt: { lt: endDate },
                endsAt: { gt: startDate },
            },
        });

        if (studentAcceptedConflict) {
            const error = new Error(
                "You already have an accepted booking with a tutor during this time slot"
            );
            error.statusCode = 409;
            throw error;
        }

        // Check student overlapping PENDING bookings (strict exclusivity)
        const studentPendingConflict = await tx.booking.findFirst({
            where: {
                studentId,
                status: "PENDING",
                startsAt: { lt: endDate },
                endsAt: { gt: startDate },
            },
        });

        if (studentPendingConflict) {
            const error = new Error(
                "You already have a pending booking request overlapping this time slot"
            );
            error.statusCode = 409;
            throw error;
        }

        // Step 6: Calculate snapshotted pricing using fresh tutor rate
        const hourlyRateCoins = tutorProfile.hourlyRateCoins;
        const totalCoins = calculateTotalCoins(hourlyRateCoins, durationMinutes);

        // Pre-check student wallet balance under the lock before creating booking
        const studentWallet = await tx.wallet.findUnique({
            where: { userId: studentId },
            select: {
                id: true,
                availableCoins: true,
            },
        });

        if (!studentWallet) {
            const error = new Error("Student wallet not found");
            error.statusCode = 404;
            throw error;
        }

        if (studentWallet.availableCoins < totalCoins) {
            const error = new Error("Insufficient coin balance to book this session");
            error.statusCode = 400;
            throw error;
        }

        // Step 7: Create booking in PENDING status
        const newBooking = await tx.booking.create({
            data: {
                studentId,
                tutorId,
                subjectId,
                startsAt: startDate,
                endsAt: endDate,
                durationMinutes,
                hourlyRateCoins,
                totalCoins,
                status: "PENDING",
            },
            include: {
                student: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                tutor: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                subject: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        // Step 8: Hold coins in student's wallet using internal helper
        await holdBookingCoins(tx, {
            studentId,
            bookingId: newBooking.id,
            totalCoins,
            createdBy: studentId,
            note: "Coins placed on hold for booking request",
        });

        // Step 9: Create BOOKING_REQUESTED notification for the tutor inside transaction
        const studentName = newBooking.student?.name || "A student";
        const subjectName = newBooking.subject?.name;
        const subjectText = subjectName ? ` for ${subjectName}` : "";

        await tx.notification.create({
            data: {
                userId: newBooking.tutorId,
                type: "BOOKING_REQUESTED",
                title: "New Booking Request",
                body: `${studentName} requested a ${newBooking.durationMinutes}-minute session${subjectText}.`,
                data: {
                    bookingId: newBooking.id,
                    studentId: newBooking.studentId,
                    subjectId: newBooking.subjectId,
                    startsAt: newBooking.startsAt.toISOString(),
                    endsAt: newBooking.endsAt.toISOString(),
                    durationMinutes: newBooking.durationMinutes,
                },
            },
        });

        return newBooking;
    }, {
        timeout: 50000,
    });

    return formatBooking(booking);
};

/**
 * 2. Get Student's Booking History
 */
const getStudentBookings = async (studentId, query) => {
    const {
        status,
        page = 1,
        limit = 10,
        sortBy = "startsAt",
        sortOrder = "desc",
    } = query;

    const skip = (page - 1) * limit;

    const where = {
        studentId,
        ...(status && { status }),
    };

    const [bookings, total] = await Promise.all([
        prisma.booking.findMany({
            where,
            skip,
            take: limit,
            orderBy: {
                [sortBy]: sortOrder,
            },
            include: {
                tutor: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                subject: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        }),
        prisma.booking.count({ where }),
    ]);

    return {
        bookings: formatBookingList(bookings),
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        },
    };
};

/**
 * 3. Get Tutor's Booking List / History
 */
const getTutorBookings = async (tutorUserId, query) => {
    const {
        status,
        page = 1,
        limit = 10,
        sortBy = "startsAt",
        sortOrder = "desc",
    } = query;

    const skip = (page - 1) * limit;

    const where = {
        tutorId: tutorUserId,
        ...(status && { status }),
    };

    const [bookings, total] = await Promise.all([
        prisma.booking.findMany({
            where,
            skip,
            take: limit,
            orderBy: {
                [sortBy]: sortOrder,
            },
            include: {
                student: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                subject: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        }),
        prisma.booking.count({ where }),
    ]);

    return {
        bookings: formatBookingList(bookings),
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        },
    };
};

/**
 * 4. Get Single Booking by ID
 */
const getBookingById = async (userId, userRole, bookingId) => {
    const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
            student: {
                select: {
                    id: true,
                    name: true,
                    email: true,
                    profileImage: true,
                },
            },
            tutor: {
                select: {
                    id: true,
                    name: true,
                    email: true,
                    profileImage: true,
                },
            },
            subject: {
                select: {
                    id: true,
                    name: true,
                    description: true,
                },
            },
        },
    });

    if (!booking) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    const isStudent = booking.studentId === userId;
    const isTutor = booking.tutorId === userId;
    const isAdmin = userRole === "ADMIN";

    if (!isStudent && !isTutor && !isAdmin) {
        const error = new Error(
            "You do not have permission to access this booking"
        );
        error.statusCode = 403;
        throw error;
    }

    return formatBooking(booking);
};

/**
 * 5. Accept a Booking Request (TUTOR only)
 * Lock order: Level 1 Parent User rows (ORDER BY id ASC) -> Level 2 Target Booking row
 * Automatically rejects all other overlapping PENDING bookings for this tutor
 */
const acceptBooking = async (tutorUserId, bookingId, options = {}) => {
    const meetingUrl = options?.meetingUrl || null;
    // Preliminary read (outside lock)
    const preliminary = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            status: true,
            startsAt: true,
            endsAt: true,
        },
    });

    if (!preliminary) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    if (preliminary.tutorId !== tutorUserId) {
        const error = new Error("You are not authorized to accept this booking");
        error.statusCode = 403;
        throw error;
    }

    if (preliminary.status !== "PENDING") {
        const error = new Error(
            `Cannot accept booking because it is already ${preliminary.status}`
        );
        error.statusCode = 409;
        throw error;
    }

    if (new Date() >= preliminary.startsAt) {
        const error = new Error(
            "Cannot accept booking because its scheduled start time has already passed"
        );
        error.statusCode = 400;
        throw error;
    }

    // Discover initial candidate students from overlapping pending bookings
    const initialOverlaps = await prisma.booking.findMany({
        where: {
            tutorId: tutorUserId,
            status: "PENDING",
            id: { not: bookingId },
            startsAt: { lt: preliminary.endsAt },
            endsAt: { gt: preliminary.startsAt },
        },
        select: {
            studentId: true,
        },
    });

    let candidateUserIds = new Set([
        preliminary.studentId,
        tutorUserId,
        ...initialOverlaps.map((b) => b.studentId),
    ]);

    const MAX_LOCK_ATTEMPTS = 3;
    let lastError = null;

    for (let attempt = 1; attempt <= MAX_LOCK_ATTEMPTS; attempt++) {
        try {
            // Sort all user IDs deterministically in ascending alphanumeric order
            const sortedUserIds = Array.from(candidateUserIds).sort();

            // Atomic transaction following Level 1 -> Level 2 lock hierarchy
            const updatedBooking = await prisma.$transaction(async (tx) => {
                // Level 1: Parent User row locks in deterministic sorted order for ALL candidate users
                await tx.$queryRaw`
                    SELECT id FROM "users" 
                    WHERE id IN (${Prisma.join(sortedUserIds.map((id) => Prisma.sql`${id}::uuid`))})
                    ORDER BY id ASC 
                    FOR UPDATE;
                `;

                // Level 2: Target Booking row lock
                const lockedRows = await tx.$queryRaw`
                    SELECT * FROM "bookings" 
                    WHERE id = ${bookingId}::uuid 
                    FOR UPDATE;
                `;

                const booking = lockedRows[0];
                if (!booking) {
                    const error = new Error("Booking not found");
                    error.statusCode = 404;
                    throw error;
                }

                if (booking.tutor_id !== tutorUserId) {
                    const error = new Error(
                        "You are not authorized to accept this booking"
                    );
                    error.statusCode = 403;
                    throw error;
                }

                if (booking.status !== "PENDING") {
                    const error = new Error(
                        `Cannot accept booking because it is already ${booking.status}`
                    );
                    error.statusCode = 409;
                    throw error;
                }

                if (new Date() >= booking.starts_at) {
                    const error = new Error(
                        "Cannot accept booking because its scheduled start time has already passed"
                    );
                    error.statusCode = 400;
                    throw error;
                }

                const startDate = booking.starts_at;
                const endDate = booking.ends_at;

                // Check tutor overlapping ACCEPTED bookings
                const tutorAcceptedConflict = await tx.booking.findFirst({
                    where: {
                        tutorId: booking.tutor_id,
                        status: "ACCEPTED",
                        id: { not: bookingId },
                        startsAt: { lt: endDate },
                        endsAt: { gt: startDate },
                    },
                });

                if (tutorAcceptedConflict) {
                    const error = new Error(
                        "You already have an accepted booking during this time slot"
                    );
                    error.statusCode = 409;
                    throw error;
                }

                // Check student overlapping ACCEPTED bookings
                const studentAcceptedConflict = await tx.booking.findFirst({
                    where: {
                        studentId: booking.student_id,
                        status: "ACCEPTED",
                        id: { not: bookingId },
                        startsAt: { lt: endDate },
                        endsAt: { gt: startDate },
                    },
                });

                if (studentAcceptedConflict) {
                    const error = new Error(
                        "The student already has an accepted booking with another tutor during this time slot"
                    );
                    error.statusCode = 409;
                    throw error;
                }

                // Define identical filter for finding and updating overlapping pending bookings
                const overlapFilter = {
                    tutorId: booking.tutor_id,
                    status: "PENDING",
                    id: { not: bookingId },
                    startsAt: { lt: endDate },
                    endsAt: { gt: startDate },
                };

                // Re-read overlapping pending bookings under the locks with stored totalCoins
                const overlappingPendingBookings = await tx.booking.findMany({
                    where: overlapFilter,
                    select: {
                        id: true,
                        studentId: true,
                        totalCoins: true,
                    },
                });

                // Verify all overlapping students were included in the Level 1 locks
                const lockedSet = new Set(sortedUserIds);
                const missingStudentIds = overlappingPendingBookings
                    .map((b) => b.studentId)
                    .filter((sId) => !lockedSet.has(sId));

                if (missingStudentIds.length > 0) {
                    // A concurrent booking slipped in before we acquired the tutor lock.
                    // Roll back this transaction immediately to prevent lock inversion.
                    const retryErr = new Error("MISSING_LOCKS_RETRY");
                    retryErr.missingStudentIds = missingStudentIds;
                    throw retryErr;
                }

                const now = new Date();

                // Atomic update of target booking to ACCEPTED
                const accepted = await tx.booking.update({
                    where: { id: bookingId },
                    data: {
                        status: "ACCEPTED",
                        respondedAt: now,
                        ...(meetingUrl && { meetingUrl }),
                    },
                    include: {
                        student: {
                            select: {
                                id: true,
                                name: true,
                                email: true,
                                profileImage: true,
                            },
                        },
                        tutor: {
                            select: {
                                id: true,
                                name: true,
                                email: true,
                                profileImage: true,
                            },
                        },
                        subject: {
                            select: {
                                id: true,
                                name: true,
                            },
                        },
                    },
                });

                // Automatically reject all other overlapping PENDING bookings for this tutor
                if (overlappingPendingBookings.length > 0) {
                    await tx.booking.updateMany({
                        where: overlapFilter,
                        data: {
                            status: "REJECTED",
                            respondedAt: now,
                        },
                    });

                    // Release each overlapping student's held coins using internal helper
                    for (const overlappingBooking of overlappingPendingBookings) {
                        await releaseBookingCoins(tx, {
                            studentId: overlappingBooking.studentId,
                            bookingId: overlappingBooking.id,
                            totalCoins: overlappingBooking.totalCoins,
                            createdBy: tutorUserId,
                            note: "Coins released: session declined due to tutor accepting another booking for this time slot",
                        });
                    }
                }

                // Notification A: BOOKING_ACCEPTED for the confirmed student
                const tutorName = accepted.tutor?.name || "Your tutor";
                const subjectName = accepted.subject?.name;
                const subjectText = subjectName ? ` for ${subjectName}` : "";
                const meetingInfo = accepted.meetingUrl ? ` Meeting link: ${accepted.meetingUrl}` : "";

                await tx.notification.create({
                    data: {
                        userId: accepted.studentId,
                        type: "BOOKING_ACCEPTED",
                        title: "Booking Request Accepted",
                        body: `${tutorName} accepted your booking request${subjectText}.${meetingInfo}`,
                        data: {
                            bookingId: accepted.id,
                            tutorId: accepted.tutorId,
                            startsAt: accepted.startsAt.toISOString(),
                            endsAt: accepted.endsAt.toISOString(),
                            meetingUrl: accepted.meetingUrl || null,
                        },
                    },
                });

                // Notification B: BOOKING_REJECTED for each automatically rejected overlapping student
                if (overlappingPendingBookings.length > 0) {
                    const rejectionNotifications = overlappingPendingBookings.map((b) => ({
                        userId: b.studentId,
                        type: "BOOKING_REJECTED",
                        title: "Booking Request Declined",
                        body: "Your booking request was automatically declined because the tutor confirmed another session for this time slot.",
                        data: {
                            bookingId: b.id,
                            tutorId: booking.tutor_id,
                            reason: "Overlapping slot accepted with another student",
                        },
                    }));

                    await tx.notification.createMany({
                        data: rejectionNotifications,
                    });
                }

                return accepted;
            });

            return formatBooking(updatedBooking);
        } catch (err) {
            if (err.message === "MISSING_LOCKS_RETRY" && attempt < MAX_LOCK_ATTEMPTS) {
                for (const sId of err.missingStudentIds) {
                    candidateUserIds.add(sId);
                }
                lastError = err;
                continue;
            }
            if (err.message === "MISSING_LOCKS_RETRY") {
                const conflictError = new Error(
                    "Concurrent booking conflict occurred while accepting session. Please retry."
                );
                conflictError.statusCode = 409;
                throw conflictError;
            }
            throw err;
        }
    }

    throw lastError;
};

/**
 * 6. Reject a Booking Request (TUTOR only)
 * Lock order: Level 1 Parent User rows (ORDER BY id ASC) -> Level 2 Target Booking row
 */
const rejectBooking = async (tutorUserId, bookingId) => {
    // Preliminary read
    const preliminary = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            status: true,
        },
    });

    if (!preliminary) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    if (preliminary.tutorId !== tutorUserId) {
        const error = new Error("You are not authorized to reject this booking");
        error.statusCode = 403;
        throw error;
    }

    if (preliminary.status !== "PENDING") {
        const error = new Error(
            `Cannot reject booking because it is already ${preliminary.status}`
        );
        error.statusCode = 409;
        throw error;
    }

    // Atomic transaction
    const rejectedBooking = await prisma.$transaction(async (tx) => {
        // Level 1: Parent User row locks
        const [firstUserId, secondUserId] = [
            preliminary.studentId,
            preliminary.tutorId,
        ].sort();

        await tx.$queryRaw`
            SELECT id FROM "users" 
            WHERE id IN (${firstUserId}::uuid, ${secondUserId}::uuid)
            ORDER BY id ASC 
            FOR UPDATE;
        `;

        // Level 2: Target Booking row lock
        const lockedRows = await tx.$queryRaw`
            SELECT * FROM "bookings" 
            WHERE id = ${bookingId}::uuid 
            FOR UPDATE;
        `;

        const booking = lockedRows[0];
        if (!booking) {
            const error = new Error("Booking not found");
            error.statusCode = 404;
            throw error;
        }

        if (booking.tutor_id !== tutorUserId) {
            const error = new Error(
                "You are not authorized to reject this booking"
            );
            error.statusCode = 403;
            throw error;
        }

        if (booking.status !== "PENDING") {
            const error = new Error(
                `Cannot reject booking because it is already ${booking.status}`
            );
            error.statusCode = 409;
            throw error;
        }

        const rejected = await tx.booking.update({
            where: { id: bookingId },
            data: {
                status: "REJECTED",
                respondedAt: new Date(),
            },
            include: {
                student: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                tutor: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                subject: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        // Release held coins back to the student
        await releaseBookingCoins(tx, {
            studentId: rejected.studentId,
            bookingId: rejected.id,
            totalCoins: rejected.totalCoins,
            createdBy: tutorUserId,
            note: "Coins released: booking declined by tutor",
        });

        // Create BOOKING_REJECTED notification for the student inside transaction
        const tutorName = rejected.tutor?.name || "The tutor";
        const subjectName = rejected.subject?.name;
        const bodyText = subjectName
            ? `${tutorName} was unable to accept your booking request for ${subjectName}.`
            : `${tutorName} was unable to accept your booking request.`;

        await tx.notification.create({
            data: {
                userId: rejected.studentId,
                type: "BOOKING_REJECTED",
                title: "Booking Request Declined",
                body: bodyText,
                data: {
                    bookingId: rejected.id,
                    tutorId: rejected.tutorId,
                    startsAt: rejected.startsAt.toISOString(),
                    endsAt: rejected.endsAt.toISOString(),
                },
            },
        });

        return rejected;
    });

    return formatBooking(rejectedBooking);
};

/**
 * 7. Cancel a Booking (STUDENT, TUTOR, or ADMIN)
 * Lock order: Level 1 Parent User rows (ORDER BY id ASC) -> Level 2 Target Booking row
 */
const cancelBooking = async (userId, userRole, bookingId, cancellationReason) => {
    // Preliminary read
    const preliminary = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            status: true,
            startsAt: true,
        },
    });

    if (!preliminary) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    const isStudent =
        userRole === "STUDENT" && preliminary.studentId === userId;
    const isTutor = userRole === "TUTOR" && preliminary.tutorId === userId;
    const isAdmin = userRole === "ADMIN";

    if (!isStudent && !isTutor && !isAdmin) {
        const error = new Error("You are not authorized to cancel this booking");
        error.statusCode = 403;
        throw error;
    }

    if (["COMPLETED", "REJECTED", "CANCELLED", "EXPIRED"].includes(preliminary.status)) {
        const error = new Error(
            `A ${preliminary.status.toLowerCase()} booking cannot be cancelled`
        );
        error.statusCode = 400;
        throw error;
    }

    if (preliminary.status === "ACCEPTED" && new Date() >= preliminary.startsAt) {
        const error = new Error(
            "An accepted booking cannot be cancelled after its scheduled start time"
        );
        error.statusCode = 400;
        throw error;
    }

    // Atomic transaction
    const cancelledBooking = await prisma.$transaction(async (tx) => {
        // Level 1: Parent User row locks
        const [firstUserId, secondUserId] = [
            preliminary.studentId,
            preliminary.tutorId,
        ].sort();

        await tx.$queryRaw`
            SELECT id FROM "users" 
            WHERE id IN (${firstUserId}::uuid, ${secondUserId}::uuid)
            ORDER BY id ASC 
            FOR UPDATE;
        `;

        // Level 2: Target Booking row lock
        const lockedRows = await tx.$queryRaw`
            SELECT * FROM "bookings" 
            WHERE id = ${bookingId}::uuid 
            FOR UPDATE;
        `;

        const booking = lockedRows[0];
        if (!booking) {
            const error = new Error("Booking not found");
            error.statusCode = 404;
            throw error;
        }

        // Revalidate authorization inside transaction on locked booking record
        const studentId = booking.student_id || booking.studentId;
        const tutorId = booking.tutor_id || booking.tutorId;
        const isStudent = userRole === "STUDENT" && studentId === userId;
        const isTutor = userRole === "TUTOR" && tutorId === userId;
        const isAdmin = userRole === "ADMIN";

        if (!isStudent && !isTutor && !isAdmin) {
            const error = new Error(
                "You are not authorized to cancel this booking"
            );
            error.statusCode = 403;
            throw error;
        }

        if (["COMPLETED", "REJECTED", "CANCELLED", "EXPIRED"].includes(booking.status)) {
            const error = new Error(
                `A ${booking.status.toLowerCase()} booking cannot be cancelled`
            );
            error.statusCode = 400;
            throw error;
        }

        if (booking.status === "ACCEPTED" && new Date() >= booking.starts_at) {
            const error = new Error(
                "An accepted booking cannot be cancelled after its scheduled start time"
            );
            error.statusCode = 400;
            throw error;
        }

        const cancelled = await tx.booking.update({
            where: { id: bookingId },
            data: {
                status: "CANCELLED",
                cancelledBy: userId,
                cancellationReason,
            },
            include: {
                student: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                tutor: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                subject: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        // Release held coins back to the student
        await releaseBookingCoins(tx, {
            studentId: cancelled.studentId,
            bookingId: cancelled.id,
            totalCoins: cancelled.totalCoins,
            createdBy: userId,
            note: cancellationReason
                ? `Coins released: booking cancelled (${cancellationReason})`
                : "Coins released: booking cancelled",
        });

        // Create BOOKING_CANCELLED notification(s) inside transaction
        const studentName = cancelled.student?.name || "The student";
        const tutorName = cancelled.tutor?.name || "The tutor";
        const subjectName = cancelled.subject?.name;
        const subjectText = subjectName ? ` for ${subjectName}` : "";
        const reasonText = cancellationReason ? ` Reason: ${cancellationReason}` : "";
        const commonData = {
            bookingId: cancelled.id,
            cancelledBy: userId,
            cancellerRole: userRole,
            cancellationReason: cancellationReason || null,
        };

        if (isStudent) {
            await tx.notification.create({
                data: {
                    userId: cancelled.tutorId,
                    type: "BOOKING_CANCELLED",
                    title: "Booking Cancelled by Student",
                    body: `${studentName} cancelled their booking${subjectText}.${reasonText}`,
                    data: commonData,
                },
            });
        } else if (isTutor) {
            await tx.notification.create({
                data: {
                    userId: cancelled.studentId,
                    type: "BOOKING_CANCELLED",
                    title: "Booking Cancelled by Tutor",
                    body: `${tutorName} cancelled your booking${subjectText}.${reasonText}`,
                    data: commonData,
                },
            });
        } else if (isAdmin) {
            await tx.notification.createMany({
                data: [
                    {
                        userId: cancelled.studentId,
                        type: "BOOKING_CANCELLED",
                        title: "Booking Cancelled by Administrator",
                        body: `Your booking with ${tutorName}${subjectText} was cancelled by an administrator.${reasonText}`,
                        data: commonData,
                    },
                    {
                        userId: cancelled.tutorId,
                        type: "BOOKING_CANCELLED",
                        title: "Booking Cancelled by Administrator",
                        body: `Your booking with ${studentName}${subjectText} was cancelled by an administrator.${reasonText}`,
                        data: commonData,
                    },
                ],
            });
        }

        return cancelled;
    });

    return formatBooking(cancelledBooking);
};

/**
 * 8. Complete a Booking (TUTOR or ADMIN)
 * Lock order: Level 1 Parent User rows (ORDER BY id ASC) -> Level 2 Target Booking row
 * Enforces new Date() >= booking.endsAt
 */
const completeBooking = async (userId, userRole, bookingId) => {
    // Preliminary read
    const preliminary = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            status: true,
            endsAt: true,
        },
    });

    if (!preliminary) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    const isTutor =
        userRole === "TUTOR" && preliminary.tutorId === userId;
    const isAdmin = userRole === "ADMIN";

    if (!isTutor && !isAdmin) {
        const error = new Error(
            "Only the assigned tutor or an admin can mark this booking as completed"
        );
        error.statusCode = 403;
        throw error;
    }

    if (preliminary.status !== "ACCEPTED") {
        const error = new Error(
            `Cannot complete booking because current status is ${preliminary.status}`
        );
        error.statusCode = 400;
        throw error;
    }

    if (new Date() < preliminary.endsAt) {
        const error = new Error(
            "A booking cannot be marked as completed before its scheduled end time"
        );
        error.statusCode = 400;
        throw error;
    }

    // Atomic transaction
    const completedBooking = await prisma.$transaction(async (tx) => {
        // Level 1: Parent User row locks
        const [firstUserId, secondUserId] = [
            preliminary.studentId,
            preliminary.tutorId,
        ].sort();

        await tx.$queryRaw`
            SELECT id FROM "users" 
            WHERE id IN (${firstUserId}::uuid, ${secondUserId}::uuid)
            ORDER BY id ASC 
            FOR UPDATE;
        `;

        // Level 2: Target Booking row lock
        const lockedRows = await tx.$queryRaw`
            SELECT * FROM "bookings" 
            WHERE id = ${bookingId}::uuid 
            FOR UPDATE;
        `;

        const booking = lockedRows[0];
        if (!booking) {
            const error = new Error("Booking not found");
            error.statusCode = 404;
            throw error;
        }

        // Revalidate authorization inside transaction on locked booking record
        const tutorId = booking.tutor_id || booking.tutorId;

        const isTutor = userRole === "TUTOR" && tutorId === userId;
        const isAdmin = userRole === "ADMIN";

        if (!isTutor && !isAdmin) {
            const error = new Error(
                "Only the assigned tutor or an admin can mark this booking as completed"
            );
            error.statusCode = 403;
            throw error;
        }

        if (booking.status !== "ACCEPTED") {
            const error = new Error(
                `Cannot complete booking because current status is ${booking.status}`
            );
            error.statusCode = 400;
            throw error;
        }

        if (new Date() < booking.ends_at) {
            const error = new Error(
                "A booking cannot be marked as completed before its scheduled end time"
            );
            error.statusCode = 400;
            throw error;
        }

        const completed = await tx.booking.update({
            where: { id: bookingId },
            data: {
                status: "COMPLETED",
                completedAt: new Date(),
            },
            include: {
                student: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                tutor: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                subject: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        // Capture held coins from student and credit tutor
        await captureAndDistributeBookingCoins(tx, {
            studentId: completed.studentId,
            tutorId: completed.tutorId,
            bookingId: completed.id,
            totalCoins: completed.totalCoins,
            completedBy: userId,
            note: "Coins captured and credited: booking completed",
        });

        // Create BOOKING_COMPLETED notification for the student inside transaction
        const tutorName = completed.tutor?.name || "your tutor";

        await tx.notification.create({
            data: {
                userId: completed.studentId,
                type: "BOOKING_COMPLETED",
                title: "Session Completed",
                body: `Your session with ${tutorName} has ended and was marked as completed. You can now leave a review!`,
                data: {
                    bookingId: completed.id,
                    tutorId: completed.tutorId,
                    completedAt: completed.completedAt
                        ? completed.completedAt.toISOString()
                        : new Date().toISOString(),
                },
            },
        });

        return completed;
    });

    return formatBooking(completedBooking);
};

/**
 * 9. Expire a Single Stale Pending Booking
 *
 * Atomically transitions a PENDING booking whose startsAt <= now to EXPIRED,
 * releases held coins back to the student's available wallet balance,
 * records a BOOKING_RELEASE ledger entry, and sends a notification.
 */
const expireSingleBooking = async (bookingId, options = {}) => {
    const now = options.now instanceof Date ? options.now : new Date();

    // Preliminary read
    const preliminary = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            status: true,
            startsAt: true,
            totalCoins: true,
        },
    });

    if (!preliminary) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    if (preliminary.status !== "PENDING") {
        const error = new Error(
            `Cannot expire booking because current status is ${preliminary.status}`
        );
        error.statusCode = 409;
        throw error;
    }

    if (preliminary.startsAt > now) {
        const error = new Error(
            "Booking has not reached scheduled start time yet"
        );
        error.statusCode = 400;
        throw error;
    }

    // Atomic transaction following Level 1 -> Level 2 lock hierarchy
    const expiredBooking = await prisma.$transaction(async (tx) => {
        // Level 1: Parent User row locks in deterministic sorted order
        const [firstUserId, secondUserId] = [
            preliminary.studentId,
            preliminary.tutorId,
        ].sort();

        await tx.$queryRaw`
            SELECT id FROM "users" 
            WHERE id IN (${firstUserId}::uuid, ${secondUserId}::uuid)
            ORDER BY id ASC 
            FOR UPDATE;
        `;

        // Level 2: Target Booking row lock
        const lockedRows = await tx.$queryRaw`
            SELECT * FROM "bookings" 
            WHERE id = ${bookingId}::uuid 
            FOR UPDATE;
        `;

        const booking = lockedRows[0];
        if (!booking) {
            const error = new Error("Booking not found");
            error.statusCode = 404;
            throw error;
        }

        // Recheck eligibility under locks
        if (booking.status !== "PENDING") {
            const error = new Error(
                `Cannot expire booking because current status is ${booking.status}`
            );
            error.statusCode = 409;
            throw error;
        }

        const bookingStartsAt = booking.starts_at || booking.startsAt;
        if (bookingStartsAt > now) {
            const error = new Error(
                "Booking has not reached scheduled start time yet"
            );
            error.statusCode = 400;
            throw error;
        }

        const studentId = booking.student_id || booking.studentId;
        const totalCoins = booking.total_coins || booking.totalCoins;

        // Release held coins back to the student atomically
        await releaseBookingCoins(tx, {
            studentId,
            bookingId: booking.id,
            totalCoins,
            createdBy: null,
            note: "Coins released: booking expired automatically without tutor response",
        });

        // Update booking status to EXPIRED
        const expired = await tx.booking.update({
            where: { id: bookingId },
            data: {
                status: "EXPIRED",
                respondedAt: now,
            },
            include: {
                student: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                tutor: {
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        profileImage: true,
                    },
                },
                subject: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        // Send notification to student
        await tx.notification.create({
            data: {
                userId: studentId,
                type: "SYSTEM",
                title: "Booking Request Expired",
                body: "Your booking request expired because the scheduled start time passed without being accepted. Your held coins have been returned to your wallet.",
                data: {
                    bookingId: expired.id,
                    tutorId: expired.tutorId,
                    startsAt: expired.startsAt.toISOString(),
                },
            },
        });

        return expired;
    });

    return formatBooking(expiredBooking);
};

/**
 * 10. Process a Batch of Expired Pending Bookings
 *
 * @param {object} [options]
 * @param {number} [options.batchSize=50] - Maximum bookings to process in one batch
 * @param {Date} [options.now=new Date()] - Evaluation timestamp
 * @returns {Promise<{ totalFound: number, expiredCount: number, skippedCount: number, failedCount: number, errors: Array }>}
 */
const expirePendingBookings = async (options = {}) => {
    const batchSize = Math.max(1, Math.min(Number(options.batchSize) || 50, 500));
    const now = options.now instanceof Date ? options.now : new Date();

    const staleBookings = await prisma.booking.findMany({
        where: {
            status: "PENDING",
            startsAt: { lte: now },
        },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            startsAt: true,
        },
        orderBy: { startsAt: "asc" },
        take: batchSize,
    });

    const results = {
        totalFound: staleBookings.length,
        expiredCount: 0,
        skippedCount: 0,
        failedCount: 0,
        errors: [],
    };

    for (const booking of staleBookings) {
        try {
            await expireSingleBooking(booking.id, { now });
            results.expiredCount++;
        } catch (err) {
            if (
                err.statusCode === 409 &&
                err.message &&
                err.message.includes("Cannot expire booking because current status is")
            ) {
                // Concurrently accepted/rejected/cancelled/expired by another worker or user
                results.skippedCount++;
            } else {
                results.failedCount++;
                results.errors.push({
                    bookingId: booking.id,
                    message: err.message,
                });
                console.error(
                    `[BookingService] Failed to expire booking ${booking.id}: ${err.message}`
                );
            }
        }
    }

    return results;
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
    expireSingleBooking,
    expirePendingBookings,
};
