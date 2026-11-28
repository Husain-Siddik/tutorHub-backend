
const userService = require("./user.service");

const {
    updateProfileSchema,
    changePasswordSchema,
    userIdParamSchema,
} = require("./user.validation");

// Get Own Profile Controller
const getMyProfile = async (req, res, next) => {
    try {
        const user = await userService.getMyProfile(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Profile retrieved successfully",
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

// Update Own Profile Controller
const updateMyProfile = async (req, res, next) => {
    try {
        const validatedData = updateProfileSchema.parse(req.body);

        const user = await userService.updateMyProfile(
            req.user.id,
            validatedData
        );

        return res.status(200).json({
            success: true,
            message: "Profile updated successfully",
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

// Change Password Controller
const changePassword = async (req, res, next) => {
    try {
        const validatedData = changePasswordSchema.parse(req.body);

        await userService.changePassword(
            req.user.id,
            validatedData.currentPassword,
            validatedData.newPassword
        );

        return res.status(200).json({
            success: true,
            message: "Password changed successfully",
        });
    } catch (error) {
        next(error);
    }
};

// Get Public User Profile Controller
const getUserById = async (req, res, next) => {
    try {
        const { userId } = userIdParamSchema.parse(req.params);
        const user = await userService.getUserById(userId);

        return res.status(200).json({
            success: true,
            message: "User profile retrieved successfully",
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

// Upload Profile Image Controller
const uploadProfileImage = async (req, res, next) => {
    try {
        if (!req.file) {
            const error = new Error("Profile image is required");
            error.statusCode = 400;
            throw error;
        }

        const user = await userService.uploadProfileImage(
            req.user.id,
            req.file.buffer
        );

        return res.status(200).json({
            success: true,
            message: "Profile image uploaded successfully",
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    getMyProfile,
    updateMyProfile,
    changePassword,
    getUserById,
    uploadProfileImage
};
