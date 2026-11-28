const { z } = require("zod");

// Registration validation
const registerSchema = z.object({
    name: z
        .string()
        .trim()
        .min(2, "Name must be at least 2 characters")
        .max(100, "Name cannot exceed 100 characters"),

    email: z
        .string()
        .trim()
        .email("Please provide a valid email")
        .max(150, "Email cannot exceed 150 characters")
        .transform((value) => value.toLowerCase()),

    password: z
        .string()
        .min(8, "Password must be at least 8 characters")
        .refine(
            (value) => Buffer.byteLength(value, "utf8") <= 72,
            "Password cannot exceed 72 bytes"
        ),

    role: z.enum(
        ["STUDENT", "TUTOR"],
        "Role must be STUDENT or TUTOR"
    ),
});

// Login validation
const loginSchema = z.object({
    email: z
        .string()
        .trim()
        .email("Please provide a valid email")
        .transform((value) => value.toLowerCase()),

    password: z
        .string()
        .min(1, "Password is required"),
});

// Refresh token validation
const refreshTokenSchema = z
    .object({
        refreshToken: z
            .string({ invalid_type_error: "Refresh token must be a string" })
            .min(1, "Refresh token is required"),
    })
    .strict();

module.exports = {
    registerSchema,
    loginSchema,
    refreshTokenSchema,
};
