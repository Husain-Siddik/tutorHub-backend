const { Prisma } = require("@prisma/client");
const prisma = require("../../config/db");

/**
 * 1. Get all users with search, role, status filtering and pagination
 */
const getUsers = async (query) => {
    const { search, role, isActive, page = 1, limit = 10 } = query;
    const skip = (page - 1) * limit;

    const where = {};

    if (search) {
        where.OR = [
            { name: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
        ];
    }

    if (role) {
        where.role = role;
    }

    if (isActive !== undefined) {
        where.isActive = isActive;
    }

    const [total, users] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({
            where,
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                profileImage: true,
                isActive: true,
                createdAt: true,
                updatedAt: true,
                tutorProfile: {
                    select: {
                        isVerified: true,
                        hourlyRateCoins: true,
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
        users,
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
 * 2. Get detailed user profile by ID
 */
const getUserById = async (targetUserId) => {
    const user = await prisma.user.findUnique({
        where: { id: targetUserId },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
            profileImage: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
            tutorProfile: {
                select: {
                    id: true,
                    bio: true,
                    hourlyRateCoins: true,
                    isVerified: true,
                    createdAt: true,
                    updatedAt: true,
                    subjects: {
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
                    },
                    availabilities: {
                        select: {
                            id: true,
                            dayOfWeek: true,
                            startTime: true,
                            endTime: true,
                            timezone: true,
                            isActive: true,
                        },
                        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
                    },
                },
            },
            wallet: {
                select: {
                    id: true,
                    availableCoins: true,
                    heldCoins: true,
                    createdAt: true,
                    updatedAt: true,
                },
            },
            _count: {
                select: {
                    studentBookings: true,
                    tutorBookings: true,
                    reviewsWritten: true,
                    reviewsReceived: true,
                },
            },
        },
    });

    if (!user) {
        const error = new Error("User not found");
        error.statusCode = 404;
        throw error;
    }

    // Format wallet BigInt fields to String safely
    let formattedWallet = null;
    if (user.wallet) {
        const available = user.wallet.availableCoins;
        const held = user.wallet.heldCoins;
        const total = available + held;

        formattedWallet = {
            id: user.wallet.id,
            availableCoins: available.toString(),
            heldCoins: held.toString(),
            totalCoins: total.toString(),
            createdAt: user.wallet.createdAt,
            updatedAt: user.wallet.updatedAt,
        };
    }

    return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        profileImage: user.profileImage,
        isActive: user.isActive,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        tutorProfile: user.tutorProfile
            ? {
                id: user.tutorProfile.id,
                bio: user.tutorProfile.bio,
                hourlyRateCoins: user.tutorProfile.hourlyRateCoins,
                isVerified: user.tutorProfile.isVerified,
                createdAt: user.tutorProfile.createdAt,
                updatedAt: user.tutorProfile.updatedAt,
                subjects: user.tutorProfile.subjects.map((ts) => ts.subject),
                availabilities: user.tutorProfile.availabilities,
            }
            : null,
        wallet: formattedWallet,
        summary: {
            studentBookings: user._count.studentBookings,
            tutorBookings: user._count.tutorBookings,
            reviewsWritten: user._count.reviewsWritten,
            reviewsReceived: user._count.reviewsReceived,
        },
    };
};

/**
 * 3. Update user account status (active/inactive) with self-deactivation guard
 */
const updateUserStatus = async (adminUserId, targetUserId, isActive) => {
    // Prevent an admin from deactivating their own account
    if (adminUserId === targetUserId && isActive === false) {
        const error = new Error("Administrators cannot deactivate their own account");
        error.statusCode = 400;
        throw error;
    }

    const existingUser = await prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true },
    });

    if (!existingUser) {
        const error = new Error("User not found");
        error.statusCode = 404;
        throw error;
    }

    return prisma.user.update({
        where: { id: targetUserId },
        data: { isActive },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
            profileImage: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
        },
    });
};

/**
 * 4. Get admin dashboard statistics (users, tutors, bookings, wallets, reviews)
 */
const getDashboardStats = async () => {
    const [
        userRoleGroups,
        userActiveGroups,
        tutorVerifiedGroups,
        bookingStatusGroups,
        walletAggregate,
        totalReviews,
    ] = await Promise.all([
        prisma.user.groupBy({
            by: ["role"],
            _count: { _all: true },
        }),
        prisma.user.groupBy({
            by: ["isActive"],
            _count: { _all: true },
        }),
        prisma.tutorProfile.groupBy({
            by: ["isVerified"],
            _count: { _all: true },
        }),
        prisma.booking.groupBy({
            by: ["status"],
            _count: { _all: true },
        }),
        prisma.wallet.aggregate({
            _count: { _all: true },
            _sum: {
                availableCoins: true,
                heldCoins: true,
            },
        }),
        prisma.review.count({
            where: {
                deletedAt: null,
            },
        }),
    ]);

    // Users mapping
    const userRoleCounts = {
        STUDENT: 0,
        TUTOR: 0,
        ADMIN: 0,
    };
    let totalUsers = 0;
    userRoleGroups.forEach((group) => {
        if (userRoleCounts[group.role] !== undefined) {
            userRoleCounts[group.role] = group._count._all;
        }
        totalUsers += group._count._all;
    });

    const userActiveCounts = {
        active: 0,
        inactive: 0,
    };
    userActiveGroups.forEach((group) => {
        if (group.isActive === true) {
            userActiveCounts.active = group._count._all;
        } else if (group.isActive === false) {
            userActiveCounts.inactive = group._count._all;
        }
    });

    // Tutors mapping
    let verifiedTutors = 0;
    let unverifiedTutors = 0;
    let totalTutors = 0;
    tutorVerifiedGroups.forEach((group) => {
        if (group.isVerified === true) {
            verifiedTutors = group._count._all;
        } else if (group.isVerified === false) {
            unverifiedTutors = group._count._all;
        }
        totalTutors += group._count._all;
    });

    // Bookings mapping
    const bookingStatusCounts = {
        PENDING: 0,
        ACCEPTED: 0,
        REJECTED: 0,
        CANCELLED: 0,
        COMPLETED: 0,
    };
    let totalBookings = 0;
    bookingStatusGroups.forEach((group) => {
        if (bookingStatusCounts[group.status] !== undefined) {
            bookingStatusCounts[group.status] = group._count._all;
        }
        totalBookings += group._count._all;
    });

    // Wallets mapping with BigInt safe string formatting
    const totalWallets = walletAggregate._count?._all ?? 0;
    const totalAvailableCoins =
        walletAggregate._sum?.availableCoins != null
            ? walletAggregate._sum.availableCoins.toString()
            : "0";
    const totalHeldCoins =
        walletAggregate._sum?.heldCoins != null
            ? walletAggregate._sum.heldCoins.toString()
            : "0";

    return {
        users: {
            total: totalUsers,
            students: userRoleCounts.STUDENT,
            tutors: userRoleCounts.TUTOR,
            admins: userRoleCounts.ADMIN,
            active: userActiveCounts.active,
            inactive: userActiveCounts.inactive,
        },
        tutors: {
            total: totalTutors,
            verified: verifiedTutors,
            unverified: unverifiedTutors,
        },
        bookings: {
            total: totalBookings,
            pending: bookingStatusCounts.PENDING,
            accepted: bookingStatusCounts.ACCEPTED,
            rejected: bookingStatusCounts.REJECTED,
            cancelled: bookingStatusCounts.CANCELLED,
            completed: bookingStatusCounts.COMPLETED,
        },
        wallets: {
            total: totalWallets,
            totalAvailableCoins,
            totalHeldCoins,
        },
        reviews: {
            total: totalReviews,
        },
    };
};

/**
 * 5. Get overall booking analytics (status counts, daily stats, duration and coin aggregates)
 */
const getBookingAnalytics = async (query = {}) => {
    const { from, to } = query;

    const where = {};
    const conditions = [];

    if (from || to) {
        where.createdAt = {};
        if (from) {
            const fromDate = new Date(from);
            where.createdAt.gte = fromDate;
            conditions.push(Prisma.sql`created_at >= ${fromDate}`);
        }
        if (to) {
            const toDate = new Date(to);
            if (typeof to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(to.trim())) {
                toDate.setUTCHours(23, 59, 59, 999);
            }
            where.createdAt.lte = toDate;
            conditions.push(Prisma.sql`created_at <= ${toDate}`);
        }
    }

    const whereClause =
        conditions.length > 0
            ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`
            : Prisma.empty;

    const [statusGroups, aggregate, dailyStats] = await Promise.all([
        prisma.booking.groupBy({
            where,
            by: ["status"],
            _count: { _all: true },
        }),
        prisma.booking.aggregate({
            where,
            _sum: {
                durationMinutes: true,
                totalCoins: true,
            },
            _avg: {
                durationMinutes: true,
            },
            _count: {
                _all: true,
            },
        }),
        prisma.$queryRaw`
            SELECT
                TO_CHAR(DATE(created_at), 'YYYY-MM-DD') AS date,
                COUNT(*)::int AS count
            FROM bookings
            ${whereClause}
            GROUP BY DATE(created_at)
            ORDER BY DATE(created_at) ASC
        `,
    ]);

    // Status breakdown mapping
    const bookingStatusCounts = {
        PENDING: 0,
        ACCEPTED: 0,
        REJECTED: 0,
        CANCELLED: 0,
        COMPLETED: 0,
    };
    let totalBookings = 0;
    statusGroups.forEach((group) => {
        if (bookingStatusCounts[group.status] !== undefined) {
            bookingStatusCounts[group.status] = group._count._all;
        }
        totalBookings += group._count._all;
    });

    // Duration and coins aggregation
    const totalDurationMinutes = aggregate._sum?.durationMinutes ?? 0;
    const totalCoins =
        aggregate._sum?.totalCoins != null
            ? aggregate._sum.totalCoins.toString()
            : "0";

    const avgDurationMinutes =
        aggregate._avg?.durationMinutes != null
            ? Math.round(aggregate._avg.durationMinutes * 100) / 100
            : totalBookings > 0
            ? Math.round((totalDurationMinutes / totalBookings) * 100) / 100
            : 0;

    let averageBookingCoins = "0";
    if (totalBookings > 0 && aggregate._sum?.totalCoins != null) {
        const avgCoinsVal = Number(aggregate._sum.totalCoins) / totalBookings;
        averageBookingCoins = Number.isInteger(avgCoinsVal)
            ? avgCoinsVal.toString()
            : avgCoinsVal.toFixed(2);
    }

    // Daily statistics formatting
    const formattedDailyStats = Array.isArray(dailyStats)
        ? dailyStats.map((row) => ({
              date:
                  typeof row.date === "string"
                      ? row.date
                      : new Date(row.date).toISOString().slice(0, 10),
              count: Number(row.count),
          }))
        : [];

    return {
        overall: {
            total: totalBookings,
            pending: bookingStatusCounts.PENDING,
            accepted: bookingStatusCounts.ACCEPTED,
            rejected: bookingStatusCounts.REJECTED,
            cancelled: bookingStatusCounts.CANCELLED,
            completed: bookingStatusCounts.COMPLETED,
        },
        dateWise: formattedDailyStats,
        daily: formattedDailyStats,
        additional: {
            totalDurationMinutes,
            totalCoins,
            averageDurationMinutes: avgDurationMinutes,
            averageCoins: averageBookingCoins,
        },
    };
};

/**
 * 6. Get paginated admin bookings with multi-criteria filtering
 */
const getAdminBookings = async (query = {}) => {
    const {
        search,
        status,
        studentId,
        tutorId,
        subjectId,
        from,
        to,
        page = 1,
        limit = 10,
    } = query;
    const skip = (page - 1) * limit;

    const where = {};

    if (search) {
        where.OR = [
            { student: { name: { contains: search, mode: "insensitive" } } },
            { student: { email: { contains: search, mode: "insensitive" } } },
            { tutor: { name: { contains: search, mode: "insensitive" } } },
            { tutor: { email: { contains: search, mode: "insensitive" } } },
        ];
    }

    if (status) {
        where.status = status;
    }

    if (studentId) {
        where.studentId = studentId;
    }

    if (tutorId) {
        where.tutorId = tutorId;
    }

    if (subjectId) {
        where.subjectId = subjectId;
    }

    if (from || to) {
        where.startsAt = {};
        if (from) {
            where.startsAt.gte = new Date(from);
        }
        if (to) {
            const toDate = new Date(to);
            if (typeof to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(to.trim())) {
                toDate.setUTCHours(23, 59, 59, 999);
            }
            where.startsAt.lte = toDate;
        }
    }

    const [total, bookings] = await Promise.all([
        prisma.booking.count({ where }),
        prisma.booking.findMany({
            where,
            select: {
                id: true,
                status: true,
                startsAt: true,
                endsAt: true,
                durationMinutes: true,
                hourlyRateCoins: true,
                totalCoins: true,
                createdAt: true,
                updatedAt: true,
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
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: limit,
        }),
    ]);

    const totalPages = Math.ceil(total / limit);

    const formattedBookings = bookings.map((b) => ({
        ...b,
        totalCoins: b.totalCoins.toString(),
    }));

    return {
        bookings: formattedBookings,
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
 * 7. Get detailed booking by ID for Admin
 */
const getAdminBookingById = async (bookingId) => {
    const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            studentId: true,
            tutorId: true,
            subjectId: true,
            status: true,
            startsAt: true,
            endsAt: true,
            durationMinutes: true,
            hourlyRateCoins: true,
            totalCoins: true,
            meetingUrl: true,
            googleEventId: true,
            requestedAt: true,
            respondedAt: true,
            completedAt: true,
            cancelledBy: true,
            cancellationReason: true,
            createdAt: true,
            updatedAt: true,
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
            canceller: {
                select: {
                    id: true,
                    name: true,
                    email: true,
                    role: true,
                },
            },
        },
    });

    if (!booking) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
    }

    return {
        ...booking,
        totalCoins: booking.totalCoins.toString(),
    };
};

/**
 * 8. Get overall transaction analytics (status counts, credited/debited totals, type breakdown, daily stats)
 */
const getTransactionAnalytics = async (query = {}) => {
    const { from, to } = query;

    const conditions = [];

    if (from) {
        const fromDate = new Date(from);
        conditions.push(Prisma.sql`created_at >= ${fromDate}`);
    }
    if (to) {
        const toDate = new Date(to);
        if (typeof to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(to.trim())) {
            toDate.setUTCHours(23, 59, 59, 999);
        }
        conditions.push(Prisma.sql`created_at <= ${toDate}`);
    }

    const whereClause =
        conditions.length > 0
            ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`
            : Prisma.empty;

    const [overallResult, typeGroups, dailyResult] = await Promise.all([
        prisma.$queryRaw`
            SELECT
                COUNT(*)::int AS total_count,
                COALESCE(SUM(CASE WHEN (available_delta + held_delta) > 0 THEN (available_delta + held_delta) ELSE 0 END), 0)::text AS total_credited,
                COALESCE(SUM(CASE WHEN (available_delta + held_delta) < 0 THEN ABS(available_delta + held_delta) ELSE 0 END), 0)::text AS total_debited,
                COALESCE(SUM(available_delta + held_delta), 0)::text AS net_movement
            FROM wallet_transactions
            ${whereClause}
        `,
        prisma.$queryRaw`
            SELECT
                type,
                COUNT(*)::int AS count,
                COALESCE(SUM(GREATEST(ABS(available_delta), ABS(held_delta))), 0)::text AS total_amount
            FROM wallet_transactions
            ${whereClause}
            GROUP BY type
        `,
        prisma.$queryRaw`
            SELECT
                TO_CHAR(DATE(created_at), 'YYYY-MM-DD') AS date,
                COUNT(*)::int AS count,
                COALESCE(SUM(CASE WHEN (available_delta + held_delta) > 0 THEN (available_delta + held_delta) ELSE 0 END), 0)::text AS credited,
                COALESCE(SUM(CASE WHEN (available_delta + held_delta) < 0 THEN ABS(available_delta + held_delta) ELSE 0 END), 0)::text AS debited
            FROM wallet_transactions
            ${whereClause}
            GROUP BY DATE(created_at)
            ORDER BY DATE(created_at) ASC
        `,
    ]);

    const overallRow = overallResult && overallResult[0] ? overallResult[0] : {};
    const totalTransactions = Number(overallRow.total_count ?? 0);
    const totalCreditedCoins =
        overallRow.total_credited != null
            ? overallRow.total_credited.toString()
            : "0";
    const totalDebitedCoins =
        overallRow.total_debited != null
            ? overallRow.total_debited.toString()
            : "0";
    const netCoinMovement =
        overallRow.net_movement != null
            ? overallRow.net_movement.toString()
            : "0";

    const ALL_TRANSACTION_TYPES = [
        "BOOKING_HOLD",
        "BOOKING_RELEASE",
        "BOOKING_CAPTURE",
        "TUTOR_EARNING",
        "ADMIN_CREDIT",
        "ADMIN_DEBIT",
    ];

    const typeCountsMap = {};
    const typeAmountsMap = {};
    ALL_TRANSACTION_TYPES.forEach((t) => {
        typeCountsMap[t] = 0;
        typeAmountsMap[t] = "0";
    });

    if (Array.isArray(typeGroups)) {
        typeGroups.forEach((row) => {
            if (row && row.type) {
                typeCountsMap[row.type] = Number(row.count ?? 0);
                typeAmountsMap[row.type] =
                    row.total_amount != null
                        ? row.total_amount.toString()
                        : "0";
            }
        });
    }

    const typeWiseList = ALL_TRANSACTION_TYPES.map((t) => ({
        type: t,
        count: typeCountsMap[t],
        totalAmount: typeAmountsMap[t],
        totalCoinAmount: typeAmountsMap[t],
    }));

    const formattedDailyStats = Array.isArray(dailyResult)
        ? dailyResult.map((row) => ({
              date:
                  typeof row.date === "string"
                      ? row.date
                      : new Date(row.date).toISOString().slice(0, 10),
              count: Number(row.count ?? 0),
              creditedCoins:
                  row.credited != null ? row.credited.toString() : "0",
              debitedCoins:
                  row.debited != null ? row.debited.toString() : "0",
          }))
        : [];

    return {
        overall: {
            totalTransactions,
            totalCount: totalTransactions,
            byType: typeCountsMap,
            totalCreditedCoins,
            totalDebitedCoins,
            netCoinMovement,
        },
        dateWise: formattedDailyStats,
        daily: formattedDailyStats,
        typeWise: typeWiseList,
        byType: typeWiseList,
    };
};

/**
 * 9. Get paginated admin transactions with multi-criteria filtering
 */
const getAdminTransactions = async (query = {}) => {
    const {
        search,
        type,
        userId,
        bookingId,
        from,
        to,
        page = 1,
        limit = 10,
    } = query;
    const skip = (page - 1) * limit;

    const where = {};

    const userWhere = {};
    if (userId) {
        userWhere.id = userId;
    }
    if (search) {
        userWhere.OR = [
            { name: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
        ];
    }
    if (userId || search) {
        where.wallet = { user: userWhere };
    }

    if (type) {
        where.type = type;
    }

    if (bookingId) {
        where.bookingId = bookingId;
    }

    if (from || to) {
        where.createdAt = {};
        if (from) {
            where.createdAt.gte = new Date(from);
        }
        if (to) {
            const toDate = new Date(to);
            if (typeof to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(to.trim())) {
                toDate.setUTCHours(23, 59, 59, 999);
            }
            where.createdAt.lte = toDate;
        }
    }

    const [total, transactions] = await Promise.all([
        prisma.walletTransaction.count({ where }),
        prisma.walletTransaction.findMany({
            where,
            select: {
                id: true,
                walletId: true,
                bookingId: true,
                type: true,
                availableDelta: true,
                heldDelta: true,
                idempotencyKey: true,
                note: true,
                createdAt: true,
                wallet: {
                    select: {
                        userId: true,
                        user: {
                            select: {
                                id: true,
                                name: true,
                                email: true,
                                profileImage: true,
                            },
                        },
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

    const formattedTransactions = transactions.map((t) => ({
        id: t.id,
        walletId: t.walletId,
        bookingId: t.bookingId,
        type: t.type,
        availableDelta: t.availableDelta.toString(),
        heldDelta: t.heldDelta.toString(),
        idempotencyKey: t.idempotencyKey,
        note: t.note,
        createdAt: t.createdAt,
        user: t.wallet?.user || null,
        booking: t.booking || null,
    }));

    return {
        transactions: formattedTransactions,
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
 * 10. Get detailed wallet transaction by ID for Admin
 */
const getAdminTransactionById = async (transactionId) => {
    const transaction = await prisma.walletTransaction.findUnique({
        where: { id: transactionId },
        select: {
            id: true,
            walletId: true,
            bookingId: true,
            type: true,
            availableDelta: true,
            heldDelta: true,
            idempotencyKey: true,
            note: true,
            createdBy: true,
            createdAt: true,
            wallet: {
                select: {
                    userId: true,
                    user: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            profileImage: true,
                        },
                    },
                },
            },
            booking: {
                select: {
                    id: true,
                    studentId: true,
                    tutorId: true,
                    subjectId: true,
                    startsAt: true,
                    endsAt: true,
                    durationMinutes: true,
                    hourlyRateCoins: true,
                    totalCoins: true,
                    status: true,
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
            },
            creator: {
                select: {
                    id: true,
                    name: true,
                    email: true,
                    role: true,
                },
            },
        },
    });

    if (!transaction) {
        const error = new Error("Transaction not found");
        error.statusCode = 404;
        throw error;
    }

    let formattedBooking = null;
    if (transaction.booking) {
        formattedBooking = {
            ...transaction.booking,
            totalCoins: transaction.booking.totalCoins.toString(),
        };
    }

    return {
        id: transaction.id,
        walletId: transaction.walletId,
        bookingId: transaction.bookingId,
        type: transaction.type,
        availableDelta: transaction.availableDelta.toString(),
        heldDelta: transaction.heldDelta.toString(),
        idempotencyKey: transaction.idempotencyKey,
        note: transaction.note,
        createdBy: transaction.createdBy,
        createdAt: transaction.createdAt,
        user: transaction.wallet?.user || null,
        booking: formattedBooking,
        creator: transaction.creator || null,
    };
};

module.exports = {
    getUsers,
    getUserById,
    updateUserStatus,
    getDashboardStats,
    getBookingAnalytics,
    getAdminBookings,
    getAdminBookingById,
    getTransactionAnalytics,
    getAdminTransactions,
    getAdminTransactionById,
};
