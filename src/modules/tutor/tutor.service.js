const prisma = require("../../config/db");

// Create Tutor Profile
const createTutorProfile = async (userId, profileData) => {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
            id: true,
            role: true,
        },
    });

    if (!user || user.role !== "TUTOR") {
        const error = new Error("Only tutors can create a tutor profile");
        error.statusCode = 403;
        throw error;
    }

    const existingProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
    });

    if (existingProfile) {
        const error = new Error("Tutor profile already exists");
        error.statusCode = 409;
        throw error;
    }

    return prisma.tutorProfile.create({
        data: {
            userId,
            bio: profileData.bio,
            hourlyRateCoins: profileData.hourlyRateCoins,
        },
        select: {
            id: true,
            userId: true,
            bio: true,
            hourlyRateCoins: true,
            isVerified: true,
            createdAt: true,
            updatedAt: true,
        },
    });
};

// Get Own Tutor Profile
const getMyTutorProfile = async (userId) => {
    const profile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: {
            id: true,
            userId: true,
            bio: true,
            hourlyRateCoins: true,
            isVerified: true,
            createdAt: true,
            updatedAt: true,
        },
    });

    if (!profile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    return profile;
};

// Update Own Tutor Profile
const updateTutorProfile = async (userId, profileData) => {
    const existingProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
    });

    if (!existingProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    return prisma.tutorProfile.update({
        where: { userId },
        data: profileData,
        select: {
            id: true,
            userId: true,
            bio: true,
            hourlyRateCoins: true,
            isVerified: true,
            updatedAt: true,
        },
    });
};

// Add Subject to Tutor
const addTutorSubject = async (userId, subjectId) => {
    const tutorProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!tutorProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    const subject = await prisma.subject.findUnique({
        where: { id: subjectId },
    });

    if (!subject) {
        const error = new Error("Subject not found");
        error.statusCode = 404;
        throw error;
    }

    const existingTutorSubject = await prisma.tutorSubject.findUnique({
        where: {
            tutorId_subjectId: {
                tutorId: tutorProfile.id,
                subjectId,
            },
        },
    });

    if (existingTutorSubject) {
        const error = new Error("Subject already added to your profile");
        error.statusCode = 409;
        throw error;
    }

    return prisma.tutorSubject.create({
        data: {
            tutorId: tutorProfile.id,
            subjectId,
        },
        select: {
            id: true,
            subject: {
                select: {
                    id: true,
                    name: true,
                    description: true,
                },
            },
        },
    });
};

// Remove Subject from Tutor
const removeTutorSubject = async (userId, subjectId) => {
    const tutorProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!tutorProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    const existingTutorSubject = await prisma.tutorSubject.findUnique({
        where: {
            tutorId_subjectId: {
                tutorId: tutorProfile.id,
                subjectId,
            },
        },
    });

    if (!existingTutorSubject) {
        const error = new Error("Subject not found in your profile");
        error.statusCode = 404;
        throw error;
    }

    await prisma.tutorSubject.delete({
        where: {
            tutorId_subjectId: {
                tutorId: tutorProfile.id,
                subjectId,
            },
        },
    });

    return true;
};

// Get Tutor Subjects
const getMyTutorSubjects = async (userId) => {
    const tutorProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!tutorProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    const tutorSubjects = await prisma.tutorSubject.findMany({
        where: {
            tutorId: tutorProfile.id,
        },
        select: {
            id: true,
            createdAt: true,
            subject: {
                select: {
                    id: true,
                    name: true,
                    description: true,
                },
            },
        },
        orderBy: {
            createdAt: "desc",
        },
    });

    return tutorSubjects.map((item) => ({
        id: item.subject.id,
        name: item.subject.name,
        description: item.subject.description,
        addedAt: item.createdAt,
    }));
};


// Convert HH:mm to Date for Prisma Time field
const convertTimeToDate = (time) => {
    return new Date(`1970-01-01T${time}:00.000Z`);
};

// Format Prisma Time field to HH:mm
const formatTime = (date) => {
    return `${String(date.getUTCHours()).padStart(2, "0")}:${String(
        date.getUTCMinutes()
    ).padStart(2, "0")}`;
};

// Create Tutor Availability
const createAvailability = async (userId, availabilityData) => {
    const tutorProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!tutorProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    const { dayOfWeek, startTime, endTime, timezone } = availabilityData;

    const existingAvailabilities = await prisma.tutorAvailability.findMany({
        where: {
            tutorId: tutorProfile.id,
            dayOfWeek,
            timezone,
            isActive: true,
        },
    });

    const newStart = startTime;
    const newEnd = endTime;

    const hasOverlap = existingAvailabilities.some((item) => {
        const existingStart = formatTime(item.startTime);
        const existingEnd = formatTime(item.endTime);

        return newStart < existingEnd && newEnd > existingStart;
    });

    if (hasOverlap) {
        const error = new Error(
            "This availability overlaps with an existing schedule"
        );
        error.statusCode = 409;
        throw error;
    }

    return prisma.tutorAvailability.create({
        data: {
            tutorId: tutorProfile.id,
            dayOfWeek,
            startTime: convertTimeToDate(startTime),
            endTime: convertTimeToDate(endTime),
            timezone,
        },
        select: {
            id: true,
            dayOfWeek: true,
            startTime: true,
            endTime: true,
            timezone: true,
            isActive: true,
            createdAt: true,
        },
    });
};


// Get Tutor Availabilities
const getMyAvailabilities = async (userId) => {
    const tutorProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!tutorProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    return prisma.tutorAvailability.findMany({
        where: {
            tutorId: tutorProfile.id,
        },
        select: {
            id: true,
            dayOfWeek: true,
            startTime: true,
            endTime: true,
            timezone: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
        },
        orderBy: [
            { dayOfWeek: "asc" },
            { startTime: "asc" },
        ],
    });
};

// Update Availability
const updateAvailability = async (userId, availabilityId, updateData) => {
    const tutorProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!tutorProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    // Find availability owned by this tutor
    const availability = await prisma.tutorAvailability.findFirst({
        where: {
            id: availabilityId,
            tutorId: tutorProfile.id,
        },
    });

    if (!availability) {
        const error = new Error("Availability not found");
        error.statusCode = 404;
        throw error;
    }

    const startTime = updateData.startTime || formatTime(availability.startTime);
    const endTime = updateData.endTime || formatTime(availability.endTime);

    if (startTime >= endTime) {
        const error = new Error("End time must be later than start time");
        error.statusCode = 400;
        throw error;
    }

    const dayOfWeek = updateData.dayOfWeek ?? availability.dayOfWeek;
    const timezone = updateData.timezone ?? availability.timezone;
    const isActive = updateData.isActive ?? availability.isActive;

    // Check overlapping schedules
    if (isActive) {
        const existingAvailabilities = await prisma.tutorAvailability.findMany({
            where: {
                tutorId: tutorProfile.id,
                dayOfWeek,
                timezone,
                isActive: true,
                NOT: { id: availabilityId },
            },
        });

        const hasOverlap = existingAvailabilities.some((item) => {
            const existingStart = formatTime(item.startTime);
            const existingEnd = formatTime(item.endTime);

            return startTime < existingEnd && endTime > existingStart;
        });

        if (hasOverlap) {
            const error = new Error(
                "This availability overlaps with an existing schedule"
            );
            error.statusCode = 409;
            throw error;
        }
    }

    return prisma.tutorAvailability.update({
        where: { id: availabilityId },
        data: {
            ...updateData,
            startTime: updateData.startTime
                ? convertTimeToDate(updateData.startTime)
                : undefined,
            endTime: updateData.endTime
                ? convertTimeToDate(updateData.endTime)
                : undefined,
        },
        select: {
            id: true,
            dayOfWeek: true,
            startTime: true,
            endTime: true,
            timezone: true,
            isActive: true,
            updatedAt: true,
        },
    });
};

// Delete Availability
const deleteAvailability = async (userId, availabilityId) => {
    const tutorProfile = await prisma.tutorProfile.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!tutorProfile) {
        const error = new Error("Tutor profile not found");
        error.statusCode = 404;
        throw error;
    }

    // Check ownership
    const availability = await prisma.tutorAvailability.findFirst({
        where: {
            id: availabilityId,
            tutorId: tutorProfile.id,
        },
    });

    if (!availability) {
        const error = new Error("Availability not found");
        error.statusCode = 404;
        throw error;
    }

    await prisma.tutorAvailability.delete({
        where: {
            id: availabilityId,
        },
    });

    return {
        message: "Availability deleted successfully",
    };
};

// Get Tutors (Public Listing)
const getTutors = async (query) => {
    const {
        search,
        subjectId,
        minRate,
        maxRate,
        page,
        limit,
    } = query;

    const skip = (page - 1) * limit;

    const where = {
        user: {
            is: {
                isActive: true,
                role: "TUTOR",
                ...(search && {
                    name: {
                        contains: search,
                        mode: "insensitive",
                    },
                }),
            },
        },

        ...(subjectId && {
            subjects: {
                some: {
                    subjectId,
                },
            },
        }),

        ...(minRate !== undefined || maxRate !== undefined
            ? {
                hourlyRateCoins: {
                    ...(minRate !== undefined && { gte: minRate }),
                    ...(maxRate !== undefined && { lte: maxRate }),
                },
            }
            : {}),
    };

    const [tutors, total] = await Promise.all([
        prisma.tutorProfile.findMany({
            where,
            skip,
            take: limit,
            orderBy: {
                createdAt: "desc",
            },
            select: {
                id: true,
                bio: true,
                hourlyRateCoins: true,
                isVerified: true,

                user: {
                    select: {
                        id: true,
                        name: true,
                        profileImage: true,
                    },
                },

                subjects: {
                    select: {
                        subject: {
                            select: {
                                id: true,
                                name: true,
                            },
                        },
                    },
                },
            },
        }),

        prisma.tutorProfile.count({ where }),
    ]);

    return {
        tutors,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        },
    };
};

// Get Privacy-Safe Busy Slots for a Tutor
const getTutorBusySlots = async (tutorUserId, startDateStr, endDateStr) => {
    // 1. Verify tutor exists, is active, and has role TUTOR
    const tutorUser = await prisma.user.findUnique({
        where: { id: tutorUserId },
        select: {
            id: true,
            role: true,
            isActive: true,
            tutorProfile: {
                select: { id: true },
            },
        },
    });

    if (!tutorUser || tutorUser.role !== "TUTOR" || !tutorUser.isActive) {
        const error = new Error("Tutor not found or inactive");
        error.statusCode = 404;
        throw error;
    }

    // 2. Parse date range
    const rangeStart = new Date(`${startDateStr}T00:00:00.000Z`);
    const rangeEnd = new Date(`${endDateStr}T23:59:59.999Z`);

    if (isNaN(rangeStart.getTime()) || isNaN(rangeEnd.getTime())) {
        const error = new Error("Invalid date range format");
        error.statusCode = 400;
        throw error;
    }

    if (rangeEnd < rangeStart) {
        const error = new Error("endDate cannot be before startDate");
        error.statusCode = 400;
        throw error;
    }

    // 3. Find blocking bookings overlapping the requested date range
    // Widen query boundaries by 24 hours to ensure complete timezone overlap coverage (UTC-12 to UTC+14)
    const paddedRangeStart = new Date(rangeStart.getTime() - 24 * 60 * 60 * 1000);
    const paddedRangeEnd = new Date(rangeEnd.getTime() + 24 * 60 * 60 * 1000);

    // Overlap condition: startsAt < paddedRangeEnd && endsAt > paddedRangeStart
    // Statuses that block: PENDING and ACCEPTED
    const busyBookings = await prisma.booking.findMany({
        where: {
            tutorId: tutorUserId,
            status: {
                in: ["PENDING", "ACCEPTED"],
            },
            startsAt: { lt: paddedRangeEnd },
            endsAt: { gt: paddedRangeStart },
        },
        select: {
            startsAt: true,
            endsAt: true,
        },
        orderBy: {
            startsAt: "asc",
        },
    });

    // 4. Return strictly privacy-safe time ranges only
    return busyBookings.map((b) => ({
        startsAt: b.startsAt.toISOString(),
        endsAt: b.endsAt.toISOString(),
    }));
};

module.exports = {
    createTutorProfile,
    getMyTutorProfile,
    updateTutorProfile,
    addTutorSubject,
    removeTutorSubject,
    getMyTutorSubjects,
    createAvailability,
    getMyAvailabilities,
    updateAvailability,
    deleteAvailability,
    getTutors,
    getTutorBusySlots,
};