const express = require("express");
const adminController = require("./admin.controller");
const {
    adminUserQuerySchema,
    userIdParamSchema,
    updateUserStatusSchema,
    bookingAnalyticsQuerySchema,
    adminBookingQuerySchema,
    bookingIdParamSchema,
    transactionAnalyticsQuerySchema,
    adminTransactionQuerySchema,
    transactionIdParamSchema,
} = require("./admin.validation");
const { authenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

const router = express.Router();

/**
 * Validation middleware helper
 * Validates request data (query, params, body) using the provided Zod schema.
 * Replaces the target request property with parsed & transformed data.
 */
const validate = (schema, source = "body") => {
    return (req, res, next) => {
        try {
            const parsed = schema.parse(req[source]);
            // In Express 5, req.query has a getter without a setter on IncomingMessage prototype.
            // Using Object.defineProperty guarantees clean and safe assignment for all sources.
            Object.defineProperty(req, source, {
                value: parsed,
                writable: true,
                enumerable: true,
                configurable: true,
            });
            next();
        } catch (error) {
            next(error);
        }
    };
};

// All admin routes require authentication and ADMIN role
router.use(authenticate, authorize("ADMIN"));

// Dashboard Statistics
router.get("/dashboard/stats", adminController.getDashboardStats);

// Booking Analytics
router.get(
    "/dashboard/bookings",
    validate(bookingAnalyticsQuerySchema, "query"),
    adminController.getBookingAnalytics
);

// Booking Management
router.get(
    "/bookings",
    validate(adminBookingQuerySchema, "query"),
    adminController.getAdminBookings
);

router.get(
    "/bookings/:bookingId",
    validate(bookingIdParamSchema, "params"),
    adminController.getAdminBookingById
);

// Transaction Analytics
router.get(
    "/dashboard/transactions",
    validate(transactionAnalyticsQuerySchema, "query"),
    adminController.getTransactionAnalytics
);

// Transaction Management
router.get(
    "/transactions",
    validate(adminTransactionQuerySchema, "query"),
    adminController.getAdminTransactions
);

router.get(
    "/transactions/:transactionId",
    validate(transactionIdParamSchema, "params"),
    adminController.getAdminTransactionById
);

// 1. Get all users with search, role, status filtering and pagination
router.get(
    "/users",
    validate(adminUserQuerySchema, "query"),
    adminController.getUsers
);

// 2. Update user account status (active/inactive)
router.patch(
    "/users/:userId/status",
    validate(userIdParamSchema, "params"),
    validate(updateUserStatusSchema, "body"),
    adminController.updateUserStatus
);

// 3. Get detailed user profile by ID
router.get(
    "/users/:userId",
    validate(userIdParamSchema, "params"),
    adminController.getUserById
);

module.exports = router;
