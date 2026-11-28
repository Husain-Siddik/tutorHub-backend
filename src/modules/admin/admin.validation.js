const { z } = require("zod");

// 1. Admin User Query Filter & Pagination Validation
const adminUserQuerySchema = z
    .object({
        search: z.string().trim().optional(),
        role: z.enum(["STUDENT", "TUTOR", "ADMIN"]).optional(),
        isActive: z
            .preprocess((val) => {
                if (val === undefined || val === null || val === "") return undefined;
                if (val === "true" || val === true) return true;
                if (val === "false" || val === false) return false;
                return val;
            }, z.boolean({ message: "isActive must be a boolean (true or false)" }).optional()),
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

// 2. Admin Generic Pagination Query Validation
const adminPaginationQuerySchema = z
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

// 3. User ID Route Parameter Validation
const userIdParamSchema = z
    .object({
        userId: z.string().uuid("Invalid user ID format"),
    })
    .strict();

// 4. Update User Account Status Validation
const updateUserStatusSchema = z
    .object({
        isActive: z.boolean({
            required_error: "isActive is required",
            invalid_type_error: "isActive must be a boolean",
        }),
    })
    .strict();

// 5. Tutor Profile ID Route Parameter Validation
const tutorProfileIdParamSchema = z
    .object({
        tutorProfileId: z.string().uuid("Invalid tutor profile ID format"),
    })
    .strict();

// Helper schema for parsing and validating dates
const dateStringSchema = z
    .string()
    .trim()
    .refine((val) => !isNaN(new Date(val).getTime()), {
        message: "Invalid date format",
    });

// 6. Admin Booking Analytics Query Validation
const bookingAnalyticsQuerySchema = z
    .object({
        from: dateStringSchema.optional(),
        to: dateStringSchema.optional(),
    })
    .strict()
    .superRefine((data, ctx) => {
        if (data.from && data.to) {
            if (new Date(data.from) > new Date(data.to)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: "'from' date cannot be later than 'to' date",
                    path: ["from"],
                });
            }
        }
    });

// 7. Admin Booking List Query Validation
const adminBookingQuerySchema = z
    .object({
        search: z.string().trim().optional(),
        status: z
            .enum(["PENDING", "ACCEPTED", "REJECTED", "CANCELLED", "COMPLETED"])
            .optional(),
        studentId: z.string().uuid("Invalid student ID format").optional(),
        tutorId: z.string().uuid("Invalid tutor ID format").optional(),
        subjectId: z.string().uuid("Invalid subject ID format").optional(),
        from: dateStringSchema.optional(),
        to: dateStringSchema.optional(),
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
    .strict()
    .superRefine((data, ctx) => {
        if (data.from && data.to) {
            if (new Date(data.from) > new Date(data.to)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: "'from' date cannot be later than 'to' date",
                    path: ["from"],
                });
            }
        }
    });

// 8. Booking ID Route Parameter Validation
const bookingIdParamSchema = z
    .object({
        bookingId: z.string().uuid("Invalid booking ID format"),
    })
    .strict();

// 9. Admin Transaction Analytics Query Validation
const transactionAnalyticsQuerySchema = z
    .object({
        from: dateStringSchema.optional(),
        to: dateStringSchema.optional(),
    })
    .strict()
    .superRefine((data, ctx) => {
        if (data.from && data.to) {
            if (new Date(data.from) > new Date(data.to)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: "'from' date cannot be later than 'to' date",
                    path: ["from"],
                });
            }
        }
    });

// 10. Admin Transaction List Query Validation
const adminTransactionQuerySchema = z
    .object({
        search: z.string().trim().optional(),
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
        userId: z.string().uuid("Invalid user ID format").optional(),
        bookingId: z.string().uuid("Invalid booking ID format").optional(),
        from: dateStringSchema.optional(),
        to: dateStringSchema.optional(),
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
    .strict()
    .superRefine((data, ctx) => {
        if (data.from && data.to) {
            if (new Date(data.from) > new Date(data.to)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: "'from' date cannot be later than 'to' date",
                    path: ["from"],
                });
            }
        }
    });

// 11. Transaction ID Route Parameter Validation
const transactionIdParamSchema = z
    .object({
        transactionId: z.string().uuid("Invalid transaction ID format"),
    })
    .strict();

module.exports = {
    adminUserQuerySchema,
    adminPaginationQuerySchema,
    userIdParamSchema,
    updateUserStatusSchema,
    tutorProfileIdParamSchema,
    bookingAnalyticsQuerySchema,
    adminBookingQuerySchema,
    bookingIdParamSchema,
    transactionAnalyticsQuerySchema,
    adminTransactionQuerySchema,
    transactionIdParamSchema,
};
