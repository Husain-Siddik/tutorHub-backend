const { z } = require("zod");

// Notification Query Filter & Pagination Validation
const notificationQuerySchema = z
    .object({
        page: z.preprocess(
            (val) => (val === undefined ? 1 : Number(val)),
            z.number().int().min(1, "Page must be at least 1").default(1)
        ),
        limit: z.preprocess(
            (val) => (val === undefined ? 10 : Number(val)),
            z
                .number()
                .int()
                .min(1, "Limit must be at least 1")
                .max(100, "Limit cannot exceed 100")
                .default(10)
        ),
        read: z
            .preprocess((val) => {
                if (val === undefined || val === null || val === "") return undefined;
                if (val === "true" || val === true) return true;
                if (val === "false" || val === false) return false;
                return val;
            }, z.boolean({ message: "read must be a boolean (true or false)" }).optional()),
        type: z
            .enum([
                "BOOKING_REQUESTED",
                "BOOKING_ACCEPTED",
                "BOOKING_REJECTED",
                "BOOKING_CANCELLED",
                "BOOKING_COMPLETED",
                "REVIEW_RECEIVED",
                "WALLET_CREDITED",
                "WALLET_DEBITED",
                "TUTOR_VERIFIED",
                "SYSTEM",
            ])
            .optional(),
    })
    .strict();

// Notification ID Route Parameter Validation
const notificationIdParamSchema = z
    .object({
        notificationId: z.string().uuid("Invalid notification ID format"),
    })
    .strict();

module.exports = {
    notificationQuerySchema,
    notificationIdParamSchema,
};
