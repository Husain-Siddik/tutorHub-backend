const { z } = require("zod");

// Create Review Validation
const createReviewSchema = z
    .object({
        bookingId: z.string().uuid("Invalid booking ID format"),
        rating: z
            .number()
            .int("Rating must be an integer")
            .min(1, "Rating must be between 1 and 5")
            .max(5, "Rating must be between 1 and 5"),
        comment: z
            .string()
            .trim()
            .min(3, "Comment must be at least 3 characters")
            .max(2000, "Comment cannot exceed 2000 characters")
            .optional(),
    })
    .strict();

// Review Query Filter & Pagination Validation
const reviewQuerySchema = z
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
    })
    .strict();

// Tutor ID Route Parameter Validation
const tutorIdParamSchema = z
    .object({
        tutorId: z.string().uuid("Invalid tutor ID format"),
    })
    .strict();

module.exports = {
    createReviewSchema,
    reviewQuerySchema,
    tutorIdParamSchema,
};
