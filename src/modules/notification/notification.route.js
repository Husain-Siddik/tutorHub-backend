const express = require("express");
const notificationController = require("./notification.controller");
const { authenticate } = require("../../middlewares/auth.middleware");

const router = express.Router();

// All notification routes require authentication
router.use(authenticate);

// 1. Get notifications
router.get("/", notificationController.getMyNotifications);

// 2. Get unread notification count
router.get("/unread-count", notificationController.getUnreadCount);

// 3. Generate Neon Realtime sealed queries for authenticated user
router.post("/realtime/seal", notificationController.getRealtimeSealedQueries);

// 3. Mark all notifications as read (MUST be declared before /:notificationId/read)
router.patch("/read-all", notificationController.markAllAsRead);

// 4. Mark single notification as read
router.patch("/:notificationId/read", notificationController.markAsRead);

// 5. Delete single notification
router.delete("/:notificationId", notificationController.deleteNotification);

module.exports = router;
