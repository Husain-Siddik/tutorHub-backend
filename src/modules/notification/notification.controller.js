const notificationService = require("./notification.service");
const {
    notificationQuerySchema,
    notificationIdParamSchema,
} = require("./notification.validation");

// 1. Get authenticated user's notifications
const getMyNotifications = async (req, res, next) => {
    try {
        const validatedQuery = notificationQuerySchema.parse(req.query);
        const result = await notificationService.getMyNotifications(
            req.user.id,
            validatedQuery
        );

        return res.status(200).json({
            success: true,
            message: "Notifications retrieved successfully",
            data: result.notifications,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 2. Get unread notification count
const getUnreadCount = async (req, res, next) => {
    try {
        const result = await notificationService.getUnreadCount(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Unread notification count retrieved successfully",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

// 3. Mark single notification as read
const markAsRead = async (req, res, next) => {
    try {
        const { notificationId } = notificationIdParamSchema.parse(req.params);
        const notification = await notificationService.markAsRead(
            req.user.id,
            notificationId
        );

        return res.status(200).json({
            success: true,
            message: "Notification marked as read successfully",
            data: notification,
        });
    } catch (error) {
        next(error);
    }
};

// 4. Mark all unread notifications as read
const markAllAsRead = async (req, res, next) => {
    try {
        const result = await notificationService.markAllAsRead(req.user.id);

        return res.status(200).json({
            success: true,
            message: result.message,
            data: {
                updatedCount: result.updatedCount,
            },
        });
    } catch (error) {
        next(error);
    }
};

// 5. Delete single notification
const deleteNotification = async (req, res, next) => {
    try {
        const { notificationId } = notificationIdParamSchema.parse(req.params);
        const result = await notificationService.deleteNotification(
            req.user.id,
            notificationId
        );

        return res.status(200).json({
            success: true,
            message: result.message,
        });
    } catch (error) {
        next(error);
    }
};

// 6. Generate Neon Realtime sealed queries for authenticated user
const getRealtimeSealedQueries = async (req, res, next) => {
    try {
        const result = await notificationService.getRealtimeSealedQueries(
            req.user.id
        );

        return res.status(200).json({
            success: true,
            message: "Realtime sealed queries generated successfully",
            data: result,
        });
    } catch (error) {
        next(error);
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
