const { z } = require("zod");

// Create Tutor Profile Validation
const createTutorProfileSchema = z.object({
    bio: z
        .string()
        .trim()
        .min(20, "Bio must be at least 20 characters")
        .max(1000, "Bio cannot exceed 1000 characters"),

    hourlyRateCoins: z
        .number()
        .int("Hourly rate must be an integer")
        .positive("Hourly rate must be greater than 0"),
}).strict();

// Update Tutor Profile Validation
const updateTutorProfileSchema = z.object({
    bio: z
        .string()
        .trim()
        .min(20, "Bio must be at least 20 characters")
        .max(1000, "Bio cannot exceed 1000 characters")
        .optional(),

    hourlyRateCoins: z
        .number()
        .int("Hourly rate must be an integer")
        .positive("Hourly rate must be greater than 0")
        .optional(),
})
    .strict()
    .refine(
        (data) => Object.keys(data).length > 0,
        "At least one field is required"
    );



// Add Tutor Subject Validation
const addTutorSubjectSchema = z.object({
    subjectId: z
        .string()
        .uuid("Invalid subject ID"),
}).strict();

// Create Tutor Availability Validation
const createAvailabilitySchema = z.object({
    dayOfWeek: z
        .number()
        .int()
        .min(0, "Day must be between 0 and 6")
        .max(6, "Day must be between 0 and 6"),

    startTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Invalid start time"),

    endTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Invalid end time"),

    timezone: z
        .string()
        .min(1)
        .max(50)
        .default("Asia/Dhaka"),
})
    .strict()
    .refine(
        (data) => data.startTime < data.endTime,
        {
            message: "End time must be later than start time",
            path: ["endTime"],
        }
    );


// Update Availability Validation
const updateAvailabilitySchema = z.object({
    dayOfWeek: z.number().int().min(0).max(6).optional(),

    startTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),

    endTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),

    timezone: z.string().min(1).max(50).optional(),

    isActive: z.boolean().optional(),
})
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field is required",
    })
    .refine(
        (data) =>
            !data.startTime ||
            !data.endTime ||
            data.startTime < data.endTime,
        {
            message: "End time must be later than start time",
            path: ["endTime"],
        }
    );
// Get Tutors Query Validation
const getTutorsQuerySchema = z.object({
    search: z.string().trim().optional(),

    subjectId: z.string().uuid().optional(),

    minRate: z.coerce.number().int().min(1).optional(),

    maxRate: z.coerce.number().int().min(1).optional(),

    page: z.coerce.number().int().min(1).default(1),

    limit: z.coerce.number().int().min(1).max(50).default(10),
})
    .strict()
    .refine(
        (data) =>
            data.minRate === undefined ||
            data.maxRate === undefined ||
            data.minRate <= data.maxRate,
        {
            message: "Minimum rate cannot be greater than maximum rate",
            path: ["minRate"],
        }
    );


// Availability ID Validation
const availabilityIdSchema = z.object({
    availabilityId: z.string().uuid("Invalid availability ID"),
}).strict();

// Busy Slots Validation
const tutorBusySlotsParamsSchema = z.object({
    tutorId: z.string().uuid("Invalid tutor ID format"),
}).strict();

const tutorBusySlotsQuerySchema = z.object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "startDate must be in YYYY-MM-DD format"),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "endDate must be in YYYY-MM-DD format"),
}).strict();


module.exports = {
    createTutorProfileSchema,
    updateTutorProfileSchema,
    addTutorSubjectSchema,
    createAvailabilitySchema,
    updateAvailabilitySchema,
    getTutorsQuerySchema,
    availabilityIdSchema,
    tutorBusySlotsParamsSchema,
    tutorBusySlotsQuerySchema,
};