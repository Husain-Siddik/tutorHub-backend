const { z } = require("zod");

// Create Subject Validation
const createSubjectSchema = z.object({
    name: z.string().trim().min(2).max(100),

    description: z.string().trim().max(1000).optional(),
}).strict();

// Update Subject Validation
const updateSubjectSchema = z.object({
    name: z.string().trim().min(2).max(100).optional(),

    description: z.string().trim().max(1000).optional(),
})
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one field is required",
    });

// Subject ID Validation
const subjectIdSchema = z.object({
    subjectId: z.string().uuid(),
}).strict();

module.exports = {
    createSubjectSchema,
    updateSubjectSchema,
    subjectIdSchema
};
