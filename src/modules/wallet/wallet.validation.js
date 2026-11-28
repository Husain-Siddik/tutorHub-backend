const { z } = require("zod");

// Wallet Transaction Query Filter & Pagination Validation
const walletTransactionQuerySchema = z
    .object({
        type: z
            .enum([
                "BOOKING_HOLD",
                "BOOKING_RELEASE",
                "BOOKING_CAPTURE",
                "TUTOR_EARNING",
                "ADMIN_CREDIT",
                "ADMIN_DEBIT",
            ])
            .optional(),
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
    })
    .strict();

// Mock Top-Up Validation (Development/Testing only)
const mockTopUpSchema = z
    .object({
        coins: z
            .number({ invalid_type_error: "Coin amount must be a number" })
            .int("Coin amount must be an integer")
            .positive("Coin amount must be greater than zero")
            .max(50000, "Maximum mock top-up amount cannot exceed 50,000 coins"),
        idempotencyKey: z
            .string({ invalid_type_error: "Idempotency key is required" })
            .trim()
            .min(8, "Idempotency key must be at least 8 characters after trimming")
            .max(100, "Idempotency key cannot exceed 100 characters"),
    })
    .strict();

module.exports = {
    walletTransactionQuerySchema,
    mockTopUpSchema,
};
