const { z } = require("zod");

const googleCallbackSchema = z.object({
    code: z.string().optional(),
    state: z.string().min(1, "OAuth state is required"),
    error: z.string().optional(),
    error_description: z.string().optional(),
});

module.exports = {
    googleCallbackSchema,
};
