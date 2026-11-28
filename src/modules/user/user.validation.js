
const { z } = require("zod");

// Update Profile Validation
const updateProfileSchema = z.object({
    name: z
        .string()
        .trim()
        .min(2, "Name must be at least 2 characters")
        .max(100, "Name cannot exceed 100 characters"),
}).strict();

// Change Password Validation
const changePasswordSchema = z.object({
    currentPassword: z
        .string()
        .min(1, "Current password is required"),

    newPassword: z
        .string()
        .min(8, "New password must be at least 8 characters")
        .refine(
            (value) => Buffer.byteLength(value, "utf8") <= 72,
            "New password cannot exceed 72 bytes"
        ),
}).strict();

// User ID Parameter Validation
const userIdParamSchema = z.object({
    userId: z
        .string()
        .uuid("Invalid user ID format"),
}).strict();

module.exports = {
    updateProfileSchema,
    changePasswordSchema,
    userIdParamSchema,
};
