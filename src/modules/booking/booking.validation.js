const { z } = require("zod");

// Create Booking Validation
const createBookingSchema = z
    .object({
        tutorId: z.string().uuid("Invalid tutor ID format"),
        subjectId: z.string().uuid("Invalid subject ID format"),
        startsAt: z
            .string()
            .datetime({ message: "startsAt must be a valid ISO 8601 datetime string" }),
        endsAt: z
            .string()
            .datetime({ message: "endsAt must be a valid ISO 8601 datetime string" }),
    })
    .strict()
    .superRefine((data, ctx) => {
        const start = new Date(data.startsAt);
        const end = new Date(data.endsAt);
        const now = new Date();

        if (isNaN(start.getTime())) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "startsAt must be a valid date",
                path: ["startsAt"],
            });
            return;
        }

        if (isNaN(end.getTime())) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "endsAt must be a valid date",
                path: ["endsAt"],
            });
            return;
        }

        if (start <= now) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Booking start time must be in the future",
                path: ["startsAt"],
            });
        }

        if (end <= start) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Booking end time must be later than start time",
                path: ["endsAt"],
            });
            return;
        }

        if (start.getTime() % 60000 !== 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "startsAt must be aligned to an exact minute (zero seconds and zero milliseconds)",
                path: ["startsAt"],
            });
        }

        if (end.getTime() % 60000 !== 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "endsAt must be aligned to an exact minute (zero seconds and zero milliseconds)",
                path: ["endsAt"],
            });
        }

        const durationMs = end.getTime() - start.getTime();

        if (durationMs % 60000 !== 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Booking duration must be an exact number of minutes",
                path: ["endsAt"],
            });
            return;
        }

        const durationMinutes = durationMs / 60000;

        if (durationMinutes < 15) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Booking duration must be at least 15 minutes",
                path: ["endsAt"],
            });
        }

        if (durationMinutes > 360) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Booking duration cannot exceed 360 minutes (6 hours)",
                path: ["endsAt"],
            });
        }
    });

// Cancel Booking Validation
const cancelBookingSchema = z
    .object({
        cancellationReason: z
            .string()
            .trim()
            .min(3, "Cancellation reason must be at least 3 characters")
            .max(500, "Cancellation reason cannot exceed 500 characters"),
    })
    .strict();

/**
 * Strict validator for video-meeting provider URLs (Zoom, Google Meet, Microsoft Teams).
 * Enforces:
 * - String type, trimmed, max 500 characters
 * - Valid WHATWG URL
 * - Strictly HTTPS protocol (rejects http, ftp, javascript, file, data, etc.)
 * - Rejects URL username / password credentials (userinfo)
 * - Port must be default HTTPS (omitted / empty "" or "443"); rejects non-default ports
 * - Hostname normalization: lowercase, rejects trailing/leading dots (trailing dot bypasses)
 * - Exact allowlist boundary checking:
 *     - Zoom: zoom.us or <subdomain>.zoom.us with valid RFC 1123 DNS labels
 *     - Google Meet: meet.google.com
 *     - Microsoft Teams: teams.microsoft.com
 * - Automatically rejects localhost, loopback, private RFC 1918 IPs, link-local IPs,
 *   IPv6 addresses, lookalikes (zoom.us.evil.com, fakezoom.us, meet.google.com.evil.com),
 *   and all arbitrary domains.
 */
const isValidMeetingUrl = (val) => {
    if (typeof val !== "string") return false;
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > 500) return false;

    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return false;
    }

    // 1. HTTPS protocol only
    if (parsed.protocol !== "https:") return false;

    // 2. Reject credentials (username/password)
    if (parsed.username || parsed.password) return false;

    // 3. Reject non-default ports (port must be empty "" or "443")
    if (parsed.port !== "" && parsed.port !== "443") return false;

    // 4. Hostname validation and normalization
    const hostname = parsed.hostname;
    // Reject empty, leading/trailing dot bypasses (e.g. "meet.google.com.", ".zoom.us")
    if (!hostname || hostname.startsWith(".") || hostname.endsWith(".")) return false;

    const lowerHost = hostname.toLowerCase();

    // 5. Allowed provider hostname validation
    // Google Meet: exactly meet.google.com
    if (lowerHost === "meet.google.com") return true;

    // Microsoft Teams: exactly teams.microsoft.com
    if (lowerHost === "teams.microsoft.com") return true;

    // Zoom: zoom.us or <subdomain>.zoom.us where each subdomain label is a valid DNS label [a-z0-9](?:[a-z0-9-]*[a-z0-9])?
    const zoomRegex = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*zoom\.us$/;
    if (zoomRegex.test(lowerHost)) return true;

    return false;
};

// Accept Booking Validation (allows optional meetingUrl e.g. Zoom, Google Meet, or Microsoft Teams link)
const acceptBookingSchema = z
    .object({
        meetingUrl: z
            .string({ invalid_type_error: "Meeting URL must be a string" })
            .trim()
            .max(500, "Meeting URL cannot exceed 500 characters")
            .refine(
                isValidMeetingUrl,
                "Meeting URL must be a valid HTTPS URL from Zoom, Google Meet, or Microsoft Teams"
            )
            .optional(),
    })
    .strict()
    .optional();

// Booking Query Filter & Pagination Validation
const bookingQuerySchema = z
    .object({
        status: z
            .enum([
                "PENDING",
                "ACCEPTED",
                "REJECTED",
                "CANCELLED",
                "COMPLETED",
                "EXPIRED",
            ])
            .optional(),
        page: z.preprocess(
            (val) => (val === undefined ? 1 : Number(val)),
            z.number().int().min(1, "Page must be at least 1").default(1)
        ),
        limit: z.preprocess(
            (val) => (val === undefined ? 10 : Number(val)),
            z.number().int().min(1).max(100, "Limit cannot exceed 100").default(10)
        ),
        sortBy: z.enum(["startsAt", "createdAt"]).default("startsAt"),
        sortOrder: z.enum(["asc", "desc"]).default("desc"),
    })
    .strict();

// Booking ID Parameter Validation
const bookingIdSchema = z
    .object({
        bookingId: z.string().uuid("Invalid booking ID format"),
    })
    .strict();

module.exports = {
    createBookingSchema,
    cancelBookingSchema,
    acceptBookingSchema,
    bookingQuerySchema,
    bookingIdSchema,
    isValidMeetingUrl,
};
