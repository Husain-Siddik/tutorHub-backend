/**
 * Task 4.14 Meeting URL Security & Hardened Validation Test Suite
 * Target Database: tutorhub_test ONLY on localhost:5432
 */
const assert = require("assert");
const crypto = require("crypto");
const http = require("http");

// ============================================================================
// GUARD 1: PRE-CONNECTION ENVIRONMENT URL IDENTITY GUARD
// ============================================================================
const rawDbUrl = process.env.DATABASE_URL;
if (!rawDbUrl) {
    console.error("FATAL ABORT: DATABASE_URL is not set in the environment.");
    process.exit(1);
}

let parsedDbUrl;
try {
    parsedDbUrl = new URL(rawDbUrl);
} catch (e) {
    console.error("FATAL ABORT: Unable to parse DATABASE_URL.");
    process.exit(1);
}

const targetDbName = parsedDbUrl.pathname.replace(/^\//, "");
const targetHost = parsedDbUrl.hostname;
const targetPort = parsedDbUrl.port || "5432";

if (targetDbName !== "tutorhub_test") {
    console.error(`FATAL ABORT: Target database is "${targetDbName}". MUST be strictly "tutorhub_test". Aborting.`);
    process.exit(1);
}

if (targetHost !== "localhost" && targetHost !== "127.0.0.1") {
    console.error(`FATAL ABORT: Database host is "${targetHost}". MUST be strictly "localhost" or "127.0.0.1". Aborting.`);
    process.exit(1);
}

if (String(targetPort) !== "5432") {
    console.error(`FATAL ABORT: Database port is "${targetPort}". MUST be strictly "5432". Aborting.`);
    process.exit(1);
}

// Set required test environment variables
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-32-bytes-long!";
process.env.TOKEN_ENCRYPTION_KEY = process.env.TOKEN_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
process.env.NODE_ENV = "test";

const prisma = require("./src/config/db");
const app = require("./src/app");
const { acceptBookingSchema, isValidMeetingUrl } = require("./src/modules/booking/booking.validation");

// Tracking arrays for clean teardown
const createdUserIds = [];
const createdBookingIds = [];
const createdSubjectIds = [];

// HTTP server wrapper for testing API endpoints over HTTP
let server;
let baseUrl;

function startHttpServer() {
    return new Promise((resolve) => {
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });
}

function stopHttpServer() {
    return new Promise((resolve) => {
        if (server) {
            server.close(resolve);
        } else {
            resolve();
        }
    });
}

// Helper to make HTTP requests
async function makeRequest(method, endpoint, body = null, token = null) {
    const url = new URL(endpoint, baseUrl);
    const headers = { "Content-Type": "application/json" };
    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await fetch(url.toString(), {
        method,
        headers,
        body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
    });

    const status = res.status;
    let data;
    try {
        data = await res.json();
    } catch {
        data = null;
    }

    return { status, data };
}

// Helper to calculate a future slot for booking
function getFutureSlot(daysAhead = 2, startHour = 10, durationHours = 1) {
    const now = new Date();
    const futureDate = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + daysAhead,
        startHour,
        0,
        0,
        0
    ));

    const endDate = new Date(Date.UTC(
        futureDate.getUTCFullYear(),
        futureDate.getUTCMonth(),
        futureDate.getUTCDate(),
        startHour + durationHours,
        0,
        0,
        0
    ));

    return { startsAt: futureDate.toISOString(), endsAt: endDate.toISOString() };
}

// Teardown helper
async function cleanupAllTestRecords() {
    console.log("\nCleaning up test records from tutorhub_test...");
    const errors = [];

    const safeStep = async (name, fn) => {
        try {
            await fn();
        } catch (err) {
            errors.push(`[${name}]: ${err.message}`);
        }
    };

    if (createdBookingIds.length > 0) {
        await safeStep("Delete Notifications", () =>
            prisma.notification.deleteMany({
                where: {
                    OR: [
                        { userId: { in: createdUserIds } },
                        { data: { path: ["bookingId"], string_contains: "" } },
                    ],
                },
            })
        );

        await safeStep("Delete Wallet Transactions for Bookings", () =>
            prisma.walletTransaction.deleteMany({
                where: {
                    OR: [
                        { bookingId: { in: createdBookingIds } },
                        { createdBy: { in: createdUserIds } },
                    ],
                },
            })
        );

        await safeStep("Delete Bookings", () =>
            prisma.booking.deleteMany({
                where: { id: { in: createdBookingIds } },
            })
        );
    }

    if (createdUserIds.length > 0) {
        await safeStep("Delete Refresh Tokens", () =>
            prisma.refreshToken.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Notifications for Users", () =>
            prisma.notification.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete User Wallet Transactions", () =>
            prisma.walletTransaction.deleteMany({
                where: { createdBy: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Tutor Availabilities", () =>
            prisma.tutorAvailability.deleteMany({
                where: { tutor: { userId: { in: createdUserIds } } },
            })
        );

        await safeStep("Delete Tutor Subjects", () =>
            prisma.tutorSubject.deleteMany({
                where: { tutor: { userId: { in: createdUserIds } } },
            })
        );

        if (createdSubjectIds.length > 0) {
            await safeStep("Delete Subjects", () =>
                prisma.subject.deleteMany({
                    where: { id: { in: createdSubjectIds } },
                })
            );
        }

        await safeStep("Delete Tutor Profiles", () =>
            prisma.tutorProfile.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Wallets", () =>
            prisma.wallet.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Users", () =>
            prisma.user.deleteMany({
                where: { id: { in: createdUserIds } },
            })
        );
    }

    if (errors.length > 0) {
        console.warn("Cleanup encountered non-fatal issues:", errors);
    } else {
        console.log("Cleanup completed successfully.");
    }
}

async function runTestSuite() {
    let passedCount = 0;
    let failedCount = 0;

    function recordPass(testName) {
        console.log(`  [PASS] ${testName}`);
        passedCount++;
    }

    function recordFail(testName, error) {
        console.error(`  [FAIL] ${testName}`);
        console.error("         Error:", error.message);
        failedCount++;
    }

    try {
        console.log("=== Task 4.14 Meeting URL Security & Hardened Validation Test Suite ===");
        console.log(`Node Environment: ${process.env.NODE_ENV}`);
        console.log(`Database URL:     ${rawDbUrl}\n`);

        // ====================================================================
        // PART 1: VALIDATOR & SCHEMA UNIT TESTS
        // ====================================================================
        console.log("--- PART 1: Validator & Schema Unit Tests ---");

        // 1. Valid URLs from approved providers
        const validUrls = [
            { desc: "Zoom standard join URL", url: "https://zoom.us/j/123456789" },
            { desc: "Zoom subdomain URL", url: "https://us04web.zoom.us/j/123456789" },
            { desc: "Zoom multi-level subdomain", url: "https://sub1.sub2.zoom.us/j/123456789" },
            { desc: "Zoom with query parameters and secret", url: "https://zoom.us/j/9876543210?pwd=secret123&status=active" },
            { desc: "Zoom with explicit port 443", url: "https://zoom.us:443/j/123456789" },
            { desc: "Zoom with uppercase hostname", url: "https://ZOOM.US/j/123456789" },
            { desc: "Zoom with mixed case hostname", url: "https://Us04Web.Zoom.Us/j/123456789" },
            { desc: "Google Meet standard URL", url: "https://meet.google.com/abc-defg-hij" },
            { desc: "Google Meet with query and hash", url: "https://meet.google.com/abc-defg-hij?authuser=0#settings" },
            { desc: "Google Meet with uppercase hostname", url: "https://MEET.GOOGLE.COM/abc-defg-hij" },
            { desc: "Microsoft Teams meetup-join URL", url: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_xyz123" },
            { desc: "Microsoft Teams with context query params", url: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_XYZ%40thread.v2/0?context=%7B%22Tid%22%3A%22abc%22%7D" },
            { desc: "Microsoft Teams with uppercase hostname", url: "https://TEAMS.MICROSOFT.COM/l/meetup-join/abc" },
        ];

        for (const tc of validUrls) {
            try {
                assert.strictEqual(isValidMeetingUrl(tc.url), true, `Expected valid: ${tc.url}`);
                const parsed = acceptBookingSchema.parse({ meetingUrl: tc.url });
                assert.strictEqual(parsed.meetingUrl, tc.url.trim());
                recordPass(`Valid URL: ${tc.desc}`);
            } catch (err) {
                recordFail(`Valid URL: ${tc.desc}`, err);
            }
        }

        // 2. Invalid protocols
        const invalidProtocols = [
            { desc: "HTTP protocol", url: "http://zoom.us/j/123" },
            { desc: "FTP protocol", url: "ftp://zoom.us/file" },
            { desc: "Javascript pseudo-protocol", url: "javascript:alert(1)" },
            { desc: "File protocol", url: "file:///etc/passwd" },
            { desc: "Data URL", url: "data:text/html,<script>alert(1)</script>" },
            { desc: "WebSocket ws://", url: "ws://zoom.us/j/123" },
            { desc: "WebSocket wss://", url: "wss://zoom.us/j/123" },
        ];

        for (const tc of invalidProtocols) {
            try {
                assert.strictEqual(isValidMeetingUrl(tc.url), false, `Expected rejected: ${tc.url}`);
                const result = acceptBookingSchema.safeParse({ meetingUrl: tc.url });
                assert.strictEqual(result.success, false, `Schema should reject: ${tc.url}`);
                recordPass(`Reject protocol: ${tc.desc}`);
            } catch (err) {
                recordFail(`Reject protocol: ${tc.desc}`, err);
            }
        }

        // 3. Invalid hosts and lookalikes
        const invalidHosts = [
            { desc: "Arbitrary domain", url: "https://evil.com/meeting" },
            { desc: "Zoom subdomain lookalike", url: "https://zoom.us.evil.com/j/123" },
            { desc: "Fake zoom domain prefix", url: "https://fakezoom.us/j/123" },
            { desc: "Not zoom domain", url: "https://notzoom.us/j/123" },
            { desc: "Zoom dot com (not zoom.us)", url: "https://zoom.com/j/123" },
            { desc: "Zoom dot us dot com", url: "https://zoom.us.com/j/123" },
            { desc: "Google Meet lookalike domain", url: "https://meet.google.com.evil.com/meeting" },
            { desc: "Google domain but not meet subdomain", url: "https://google.com/meet" },
            { desc: "Google docs instead of meet", url: "https://docs.google.com/meeting" },
            { desc: "Teams lookalike domain", url: "https://teams.microsoft.com.attacker.com/meeting" },
            { desc: "Microsoft domain but not teams subdomain", url: "https://microsoft.com/teams" },
            { desc: "Teams dot org", url: "https://teams.microsoft.org/meeting" },
        ];

        for (const tc of invalidHosts) {
            try {
                assert.strictEqual(isValidMeetingUrl(tc.url), false, `Expected rejected: ${tc.url}`);
                const result = acceptBookingSchema.safeParse({ meetingUrl: tc.url });
                assert.strictEqual(result.success, false, `Schema should reject: ${tc.url}`);
                recordPass(`Reject host: ${tc.desc}`);
            } catch (err) {
                recordFail(`Reject host: ${tc.desc}`, err);
            }
        }

        // 4. Unsafe URL components
        const unsafeComponents = [
            { desc: "Embedded username and password", url: "https://user:pass@zoom.us/j/123" },
            { desc: "Embedded username only", url: "https://admin@meet.google.com/abc" },
            { desc: "Localhost hostname", url: "https://localhost/j/123" },
            { desc: "IPv4 loopback 127.0.0.1", url: "https://127.0.0.1/j/123" },
            { desc: "IPv4 loopback 127.0.0.2", url: "https://127.0.0.2/j/123" },
            { desc: "Private IPv4 10.x.x.x", url: "https://10.0.0.1/j/123" },
            { desc: "Private IPv4 172.16.x.x", url: "https://172.16.0.1/j/123" },
            { desc: "Private IPv4 172.31.x.x", url: "https://172.31.255.255/j/123" },
            { desc: "Private IPv4 192.168.x.x", url: "https://192.168.1.1/j/123" },
            { desc: "Link-local IPv4 169.254.x.x", url: "https://169.254.169.254/j/123" },
            { desc: "IPv6 loopback [::1]", url: "https://[::1]/j/123" },
            { desc: "IPv6 link-local [fe80::1]", url: "https://[fe80::1]/j/123" },
            { desc: "IPv6 unique local [fc00::1]", url: "https://[fc00::1]/j/123" },
            { desc: "Non-standard port 8080", url: "https://zoom.us:8080/j/123" },
            { desc: "Non-standard port 8443", url: "https://zoom.us:8443/j/123" },
            { desc: "Non-standard port 3000", url: "https://meet.google.com:3000/abc" },
            { desc: "HTTP port 80 on HTTPS", url: "https://teams.microsoft.com:80/meeting" },
            { desc: "Malformed URL (not-a-url)", url: "not-a-url" },
            { desc: "Scheme only (https://)", url: "https://" },
            { desc: "Missing scheme (://zoom.us)", url: "://zoom.us" },
            { desc: "Empty string", url: "" },
            { desc: "Whitespace only", url: "    " },
            { desc: "URL longer than 500 characters", url: "https://zoom.us/j/123?param=" + "a".repeat(500) },
            { desc: "Trailing dot in Zoom hostname", url: "https://zoom.us./j/123" },
            { desc: "Trailing dot in Meet hostname", url: "https://meet.google.com./abc" },
            { desc: "Leading dot in Zoom hostname", url: "https://.zoom.us/j/123" },
        ];

        for (const tc of unsafeComponents) {
            try {
                assert.strictEqual(isValidMeetingUrl(tc.url), false, `Expected rejected: ${tc.desc}`);
                const result = acceptBookingSchema.safeParse({ meetingUrl: tc.url });
                assert.strictEqual(result.success, false, `Schema should reject: ${tc.desc}`);
                recordPass(`Reject unsafe component: ${tc.desc}`);
            } catch (err) {
                recordFail(`Reject unsafe component: ${tc.desc}`, err);
            }
        }

        // 5. Schema options & strictness
        try {
            // Optional meetingUrl - empty object
            const emptyObj = acceptBookingSchema.parse({});
            assert.strictEqual(emptyObj.meetingUrl, undefined);
            recordPass("Schema: accepts empty body {}");

            // Optional meetingUrl - undefined
            const undefVal = acceptBookingSchema.parse({ meetingUrl: undefined });
            assert.strictEqual(undefVal.meetingUrl, undefined);
            recordPass("Schema: accepts { meetingUrl: undefined }");

            // Strict rejection of extra properties
            const strictRes = acceptBookingSchema.safeParse({
                meetingUrl: "https://zoom.us/j/123",
                extraProperty: "not_allowed",
            });
            assert.strictEqual(strictRes.success, false, "Schema must reject unexpected extra properties");
            recordPass("Schema: rejects unexpected extra properties via .strict()");

            // Non-string meetingUrl rejection
            const nonStringRes = acceptBookingSchema.safeParse({ meetingUrl: 12345 });
            assert.strictEqual(nonStringRes.success, false, "Schema must reject non-string meetingUrl");
            recordPass("Schema: rejects non-string meetingUrl");
        } catch (err) {
            recordFail("Schema options & strictness", err);
        }

        // ====================================================================
        // PART 2: INTEGRATION API TESTS OVER HTTP
        // ====================================================================
        console.log("\n--- PART 2: Integration API Tests over HTTP ---");

        await startHttpServer();

        // GUARD 2: POST-CONNECTION LIVE POSTGRESQL ENGINE IDENTITY GUARD
        const dbIdentity = await prisma.$queryRaw`
            SELECT current_database() as db_name, inet_server_port() as port;
        `;
        if (!dbIdentity || dbIdentity.length === 0) {
            throw new Error("FATAL ABORT: Failed to query PostgreSQL database identity.");
        }
        const liveDbName = dbIdentity[0].db_name;
        const livePort = Number(dbIdentity[0].port);
        if (liveDbName !== "tutorhub_test" || livePort !== 5432) {
            throw new Error(`FATAL ABORT: Database guard failed. db=${liveDbName}, port=${livePort}`);
        }
        recordPass(`PostgreSQL Guard Verified: Connected to ${liveDbName} on port ${livePort}`);

        // Seed 1 Student and 2 Tutors
        const studentEmail = `student_url_${Date.now()}@example.com`;
        const regStudent = await makeRequest("POST", "/api/auth/register", {
            name: "URL Test Student",
            email: studentEmail,
            password: "StudentPassword123!",
            role: "STUDENT",
        });
        assert.strictEqual(regStudent.status, 201);
        const studentUser = regStudent.data.data.user;
        const studentToken = regStudent.data.data.accessToken;
        createdUserIds.push(studentUser.id);

        // Grant ample test coins to student wallet for multiple booking tests
        await prisma.wallet.update({
            where: { userId: studentUser.id },
            data: { availableCoins: 5000n },
        });

        const tutor1Email = `tutor1_url_${Date.now()}@example.com`;
        const regTutor1 = await makeRequest("POST", "/api/auth/register", {
            name: "Assigned Tutor",
            email: tutor1Email,
            password: "TutorPassword123!",
            role: "TUTOR",
        });
        assert.strictEqual(regTutor1.status, 201);
        const tutor1User = regTutor1.data.data.user;
        const tutor1Token = regTutor1.data.data.accessToken;
        createdUserIds.push(tutor1User.id);

        const tutor2Email = `tutor2_url_${Date.now()}@example.com`;
        const regTutor2 = await makeRequest("POST", "/api/auth/register", {
            name: "Unassigned Tutor",
            email: tutor2Email,
            password: "TutorPassword123!",
            role: "TUTOR",
        });
        assert.strictEqual(regTutor2.status, 201);
        const tutor2User = regTutor2.data.data.user;
        const tutor2Token = regTutor2.data.data.accessToken;
        createdUserIds.push(tutor2User.id);

        // Create Tutor Profile for Tutor 1 & Tutor 2
        const tutor1Profile = await prisma.tutorProfile.create({
            data: {
                userId: tutor1User.id,
                bio: "Assigned Math Tutor",
                hourlyRateCoins: 100,
                isVerified: true,
            },
        });
        const tutor2Profile = await prisma.tutorProfile.create({
            data: {
                userId: tutor2User.id,
                bio: "Unassigned Science Tutor",
                hourlyRateCoins: 100,
                isVerified: true,
            },
        });

        // Create Subject and assign to Tutor 1
        const subject = await prisma.subject.create({
            data: {
                name: `URL Subject ${Date.now()}`,
                description: "Subject for URL validation integration tests",
            },
        });
        createdSubjectIds.push(subject.id);

        await prisma.tutorSubject.create({
            data: {
                tutorId: tutor1Profile.id,
                subjectId: subject.id,
            },
        });

        // Set Availability for Tutor 1 across all 7 days
        for (let day = 0; day <= 6; day++) {
            await prisma.tutorAvailability.create({
                data: {
                    tutorId: tutor1Profile.id,
                    dayOfWeek: day,
                    startTime: new Date("1970-01-01T00:00:00Z"),
                    endTime: new Date("1970-01-01T23:59:00Z"),
                    timezone: "UTC",
                    isActive: true,
                },
            });
        }

        // Helper to create a PENDING booking for testing
        async function createTestBooking(dayOffset, hourOffset) {
            const slot = getFutureSlot(dayOffset, hourOffset, 1);
            const res = await makeRequest(
                "POST",
                "/api/bookings",
                {
                    tutorId: tutor1User.id,
                    subjectId: subject.id,
                    startsAt: slot.startsAt,
                    endsAt: slot.endsAt,
                },
                studentToken
            );
            assert.strictEqual(res.status, 201, `Failed to create booking: ${JSON.stringify(res.data)}`);
            const booking = res.data.data;
            createdBookingIds.push(booking.id);
            return booking;
        }

        // --- Integration Test 1: Accept with valid Zoom URL ---
        try {
            const booking1 = await createTestBooking(3, 9);
            const zoomUrl = "https://zoom.us/j/9876543210?pwd=secretpassword123";
            const acceptRes = await makeRequest(
                "PATCH",
                `/api/bookings/${booking1.id}/accept`,
                { meetingUrl: zoomUrl },
                tutor1Token
            );

            assert.strictEqual(acceptRes.status, 200);
            assert.strictEqual(acceptRes.data.data.status, "ACCEPTED");

            const dbBooking = await prisma.booking.findUnique({ where: { id: booking1.id } });
            assert.strictEqual(dbBooking.status, "ACCEPTED");
            assert.strictEqual(dbBooking.meetingUrl, zoomUrl);

            // Verify student notification includes meeting link
            const notif = await prisma.notification.findFirst({
                where: { userId: studentUser.id, type: "BOOKING_ACCEPTED" },
                orderBy: { createdAt: "desc" },
            });
            assert(notif !== null, "Notification should be created for student");
            assert(notif.body.includes(zoomUrl), "Notification body should contain meetingUrl");
            recordPass("API: Accept with valid Zoom URL persists meetingUrl and notifies student");
        } catch (err) {
            recordFail("API: Accept with valid Zoom URL", err);
        }

        // --- Integration Test 2: Accept with valid Google Meet URL ---
        try {
            const booking2 = await createTestBooking(3, 11);
            const meetUrl = "https://meet.google.com/abc-defg-hij";
            const acceptRes = await makeRequest(
                "PATCH",
                `/api/bookings/${booking2.id}/accept`,
                { meetingUrl: meetUrl },
                tutor1Token
            );

            assert.strictEqual(acceptRes.status, 200);
            assert.strictEqual(acceptRes.data.data.status, "ACCEPTED");

            const dbBooking = await prisma.booking.findUnique({ where: { id: booking2.id } });
            assert.strictEqual(dbBooking.status, "ACCEPTED");
            assert.strictEqual(dbBooking.meetingUrl, meetUrl);
            recordPass("API: Accept with valid Google Meet URL persists meetingUrl");
        } catch (err) {
            recordFail("API: Accept with valid Google Meet URL", err);
        }

        // --- Integration Test 3: Accept WITHOUT meetingUrl ({}) ---
        try {
            const booking3 = await createTestBooking(3, 13);
            const acceptRes = await makeRequest(
                "PATCH",
                `/api/bookings/${booking3.id}/accept`,
                {},
                tutor1Token
            );

            assert.strictEqual(acceptRes.status, 200);
            assert.strictEqual(acceptRes.data.data.status, "ACCEPTED");

            const dbBooking = await prisma.booking.findUnique({ where: { id: booking3.id } });
            assert.strictEqual(dbBooking.status, "ACCEPTED");
            assert.strictEqual(dbBooking.meetingUrl, null);
            recordPass("API: Accept without meetingUrl ({}) succeeds with meetingUrl: null");
        } catch (err) {
            recordFail("API: Accept without meetingUrl ({})", err);
        }

        // --- Integration Test 4: Attempt accept with invalid protocol (http://) ---
        try {
            const booking4 = await createTestBooking(3, 15);
            const acceptRes = await makeRequest(
                "PATCH",
                `/api/bookings/${booking4.id}/accept`,
                { meetingUrl: "http://zoom.us/j/123456" },
                tutor1Token
            );

            assert.strictEqual(acceptRes.status, 400);
            assert.strictEqual(acceptRes.data.success, false);
            assert.strictEqual(acceptRes.data.message, "Validation failed");

            // Verify booking remains PENDING and meetingUrl is null (no partial acceptance)
            const dbBooking = await prisma.booking.findUnique({ where: { id: booking4.id } });
            assert.strictEqual(dbBooking.status, "PENDING");
            assert.strictEqual(dbBooking.meetingUrl, null);
            recordPass("API: Reject accept with HTTP protocol; booking remains PENDING");
        } catch (err) {
            recordFail("API: Reject accept with HTTP protocol", err);
        }

        // --- Integration Test 5: Attempt accept with lookalike phishing URL ---
        try {
            const booking5 = await createTestBooking(3, 17);
            const acceptRes = await makeRequest(
                "PATCH",
                `/api/bookings/${booking5.id}/accept`,
                { meetingUrl: "https://meet.google.com.evil.com/meeting" },
                tutor1Token
            );

            assert.strictEqual(acceptRes.status, 400);
            assert.strictEqual(acceptRes.data.success, false);
            assert.strictEqual(acceptRes.data.message, "Validation failed");

            const dbBooking = await prisma.booking.findUnique({ where: { id: booking5.id } });
            assert.strictEqual(dbBooking.status, "PENDING");
            assert.strictEqual(dbBooking.meetingUrl, null);
            recordPass("API: Reject accept with lookalike phishing domain; booking remains PENDING");
        } catch (err) {
            recordFail("API: Reject accept with lookalike phishing domain", err);
        }

        // --- Integration Test 6: Attempt accept with unexpected extra property ---
        try {
            const booking6 = await createTestBooking(3, 19);
            const acceptRes = await makeRequest(
                "PATCH",
                `/api/bookings/${booking6.id}/accept`,
                { meetingUrl: "https://zoom.us/j/123", maliciousField: true },
                tutor1Token
            );

            assert.strictEqual(acceptRes.status, 400);
            assert.strictEqual(acceptRes.data.success, false);
            assert.strictEqual(acceptRes.data.message, "Validation failed");

            const dbBooking = await prisma.booking.findUnique({ where: { id: booking6.id } });
            assert.strictEqual(dbBooking.status, "PENDING");
            recordPass("API: Reject accept with extra field via .strict(); booking remains PENDING");
        } catch (err) {
            recordFail("API: Reject accept with extra field", err);
        }

        // --- Integration Test 7: Unassigned tutor attempting acceptance returns HTTP 403 ---
        try {
            const booking7 = await createTestBooking(3, 21);
            const acceptRes = await makeRequest(
                "PATCH",
                `/api/bookings/${booking7.id}/accept`,
                { meetingUrl: "https://zoom.us/j/123456789" },
                tutor2Token // Tutor 2 is not the assigned tutor
            );

            assert.strictEqual(acceptRes.status, 403);
            assert.strictEqual(acceptRes.data.success, false);

            const dbBooking = await prisma.booking.findUnique({ where: { id: booking7.id } });
            assert.strictEqual(dbBooking.status, "PENDING");
            recordPass("API: Unassigned tutor rejected with HTTP 403; booking remains PENDING");
        } catch (err) {
            recordFail("API: Unassigned tutor authorization", err);
        }

    } catch (fatalErr) {
        console.error("FATAL SUITE ERROR:", fatalErr);
        failedCount++;
    } finally {
        await stopHttpServer();
        await cleanupAllTestRecords();

        // Check baseline database counts
        try {
            const remainingUsers = await prisma.user.count();
            const remainingTokens = await prisma.refreshToken.count();
            const remainingBookings = await prisma.booking.count();
            const remainingGoogle = await prisma.googleAccount.count();

            console.log("\nPost-Test Database Counts:");
            console.log(`  Users:          ${remainingUsers} (Expected: 7)`);
            console.log(`  Refresh Tokens: ${remainingTokens} (Expected: 0)`);
            console.log(`  Bookings:       ${remainingBookings} (Expected: 0)`);
            console.log(`  Google Accounts:${remainingGoogle} (Expected: 0)`);

            assert.strictEqual(remainingUsers, 7, `Expected 7 users, found ${remainingUsers}`);
            assert.strictEqual(remainingTokens, 0, `Expected 0 tokens, found ${remainingTokens}`);
            assert.strictEqual(remainingBookings, 0, `Expected 0 bookings, found ${remainingBookings}`);
            assert.strictEqual(remainingGoogle, 0, `Expected 0 Google accounts, found ${remainingGoogle}`);
            recordPass("Database baseline counts verified exactly");
        } catch (baselineErr) {
            recordFail("Database baseline verification", baselineErr);
        }

        await prisma.$disconnect();

        console.log(`\n=======================================================`);
        console.log(`Total Passed: ${passedCount}`);
        console.log(`Total Failed: ${failedCount}`);
        console.log(`=======================================================`);

        if (failedCount > 0) {
            process.exit(1);
        }
    }
}

runTestSuite();
