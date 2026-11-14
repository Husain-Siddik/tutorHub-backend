
const authorizeOwner = (paramName = "id") => {
    return (req, res, next) => {
        // Check authentication
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: "Authentication required",
            });
        }

        // Get resource owner ID from URL params
        const resourceOwnerId = req.params[paramName];

        // Check if resource exists in params
        if (!resourceOwnerId) {
            return res.status(400).json({
                success: false,
                message: "Resource owner ID is required",
            });
        }

        // Admin can access all users' resources
        if (req.user.role === "ADMIN") {
            return next();
        }

        // Check ownership
        if (req.user.id !== resourceOwnerId) {
            return res.status(403).json({
                success: false,
                message: "You cannot access another user's private resource",
            });
        }

        next();
    };
};

module.exports = {
    authorizeOwner,
};
