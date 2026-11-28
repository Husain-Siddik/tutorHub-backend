const adminService = require("./admin.service");

// 1. Get all users with search, role, status filtering and pagination
const getUsers = async (req, res, next) => {
    try {
        const result = await adminService.getUsers(req.query);

        return res.status(200).json({
            success: true,
            message: "Users fetched successfully",
            data: result.users,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 2. Get detailed user profile by ID
const getUserById = async (req, res, next) => {
    try {
        const user = await adminService.getUserById(req.params.userId);

        return res.status(200).json({
            success: true,
            message: "User retrieved successfully",
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

// 3. Update user account status (active/inactive)
const updateUserStatus = async (req, res, next) => {
    try {
        const adminUserId = req.user.id;
        const targetUserId = req.params.userId;
        const { isActive } = req.body;

        const updatedUser = await adminService.updateUserStatus(
            adminUserId,
            targetUserId,
            isActive
        );

        return res.status(200).json({
            success: true,
            message: "User status updated successfully",
            data: updatedUser,
        });
    } catch (error) {
        next(error);
    }
};

// 4. Get admin dashboard statistics
const getDashboardStats = async (req, res, next) => {
    try {
        const result = await adminService.getDashboardStats();

        return res.status(200).json({
            success: true,
            message: "Dashboard statistics fetched successfully",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

// 5. Get overall booking analytics
const getBookingAnalytics = async (req, res, next) => {
    try {
        const result = await adminService.getBookingAnalytics(req.query);

        return res.status(200).json({
            success: true,
            message: "Booking analytics fetched successfully",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

// 6. Get paginated admin bookings list
const getAdminBookings = async (req, res, next) => {
    try {
        const result = await adminService.getAdminBookings(req.query);

        return res.status(200).json({
            success: true,
            message: "Bookings fetched successfully",
            data: result.bookings,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 7. Get detailed booking by ID for Admin
const getAdminBookingById = async (req, res, next) => {
    try {
        const booking = await adminService.getAdminBookingById(
            req.params.bookingId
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

// 8. Get overall wallet transaction analytics
const getTransactionAnalytics = async (req, res, next) => {
    try {
        const result = await adminService.getTransactionAnalytics(req.query);

        return res.status(200).json({
            success: true,
            message: "Transaction analytics fetched successfully",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

// 9. Get paginated admin wallet transactions list
const getAdminTransactions = async (req, res, next) => {
    try {
        const result = await adminService.getAdminTransactions(req.query);

        return res.status(200).json({
            success: true,
            message: "Transactions fetched successfully",
            data: result.transactions,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 10. Get detailed wallet transaction by ID for Admin
const getAdminTransactionById = async (req, res, next) => {
    try {
        const transaction = await adminService.getAdminTransactionById(
            req.params.transactionId
        );

        return res.status(200).json({
            success: true,
            message: "Transaction retrieved successfully",
            data: transaction,
        });
    } catch (error) {
        next(error);
    }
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
