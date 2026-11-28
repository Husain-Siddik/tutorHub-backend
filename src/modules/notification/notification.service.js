const prisma = require("../../config/db");
const {
    getRealtimeServer,
    createRealtimeUnavailableError,
} = require("../../config/realtime");

/**
 * 1. Get notifications for the authenticated user (paginated)
 */
const getMyNotifications = async (userId, query) => {
    const { page, limit, read, type } = query;
    const skip = (page - 1) * limit;

    const where = { userId };

    if (read === true) {
        where.readAt = { not: null };
    } else if (read === false) {
        where.readAt = null;
    }

    if (type) {
        where.type = type;
    }

    const [total, notifications] = await Promise.all([
        prisma.notification.count({ where }),
        prisma.notification.findMany({
            where,
            select: {
                id: true,
                type: true,
                title: true,
                body: true,
                data: true,
                readAt: true,
                createdAt: true,
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: limit,
        }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
        notifications,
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
 * 2. Get unread notification count
 */
const getUnreadCount = async (userId) => {
    const unreadCount = await prisma.notification.count({
        where: {
            userId,
            readAt: null,
        },
    });

    return { unreadCount };
};

/**
 * 3. Mark a specific notification as read (idempotent, ownership enforced)
 */
const markAsRead = async (userId, notificationId) => {
    const notification = await prisma.notification.findUnique({
        where: { id: notificationId },
        select: {
            id: true,
            userId: true,
            type: true,
            title: true,
            body: true,
            data: true,
            readAt: true,
            createdAt: true,
        },
    });

    if (!notification || notification.userId !== userId) {
        const error = new Error("Notification not found");
        error.statusCode = 404;
        throw error;
    }

    // Idempotent: if already read, return unchanged
    if (notification.readAt !== null) {
        const { userId: _, ...safeNotification } = notification;
        return safeNotification;
    }

    return prisma.notification.update({
        where: { id: notificationId },
        data: {
            readAt: new Date(),
        },
        select: {
            id: true,
            type: true,
            title: true,
            body: true,
            data: true,
            readAt: true,
            createdAt: true,
        },
    });
};

/**
 * 4. Mark all unread notifications for authenticated user as read
 */
const markAllAsRead = async (userId) => {
    const result = await prisma.notification.updateMany({
        where: {
            userId,
            readAt: null,
        },
        data: {
            readAt: new Date(),
        },
    });

    return {
        updatedCount: result.count,
        message: "All notifications marked as read",
    };
};

/**
 * 5. Delete a specific notification (ownership enforced)
 */
const deleteNotification = async (userId, notificationId) => {
    const notification = await prisma.notification.findUnique({
        where: { id: notificationId },
        select: {
            id: true,
            userId: true,
        },
    });

    if (!notification || notification.userId !== userId) {
        const error = new Error("Notification not found");
        error.statusCode = 404;
        throw error;
    }

    await prisma.notification.delete({
        where: { id: notificationId },
    });

    return {
        message: "Notification deleted successfully",
    };
};

/**
 * 6. Generate short-lived Neon Realtime sealed queries scoped to the authenticated user
 */
const getRealtimeSealedQueries = async (userId) => {
    if (!userId || typeof userId !== "string") {
        const error = new Error("Authenticated user ID is required");
        error.statusCode = 401;
        throw error;
    }

    try {
        const { realtime, rawSql, pgParam } = await getRealtimeServer();
        const userUuidParam = pgParam.text("uuid", userId);

        const notificationsQuery = rawSql(
            'SELECT id, type, title, body, data, read_at AS "readAt", created_at AS "createdAt" FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20',
            [userUuidParam]
        );

        const unreadCountQuery = rawSql(
            'SELECT COUNT(*)::int AS "unreadCount" FROM notifications WHERE user_id = $1 AND read_at IS NULL',
            [userUuidParam]
        );

        const [notifications, unreadCount] = await Promise.all([
            realtime.seal({ query: notificationsQuery }),
            realtime.seal({ query: unreadCountQuery }),
        ]);

        return {
            notifications,
            unreadCount,
        };
    } catch (error) {
        if (error.statusCode === 503) {
            throw error;
        }
        throw createRealtimeUnavailableError(
            "Neon Realtime service is currently unavailable"
        );
    }
};

module.exports = {
    getMyNotifications,
    getUnreadCount,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    getRealtimeSealedQueries,
};
