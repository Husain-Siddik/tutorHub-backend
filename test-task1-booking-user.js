/**
 * Task 1 Comprehensive Regression & Integration Test Suite
 * Target Database: tutorhub_test ONLY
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

// Set required environment variables for offline test
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-32-bytes-long!";
process.env.NODE_ENV = "test";

// Import components after Guard 1
const prisma = require("./src/config/db");
const app = require("./src/app");
const jwt = require("jsonwebtoken");
const bookingService = require("./src/modules/booking/booking.service");
const userService = require("./src/modules/user/user.service");

// Tracking arrays for clean teardown
const createdUserIds = [];
const createdSubjectIds = [];
const createdBookingIds = [];

// Helper to create a user and wallet
async function createTestUser({ name, email, role, isActive = true }) {
    const userId = crypto.randomUUID();
    const user = await prisma.user.create({
        data: {
            id: userId,
            name,
            email,
            password: "hashedPassword123!",
            role,
            isActive,
            wallet: {
                create: {
                    availableCoins: 1000n,
                    heldCoins: 0n,
                },
            },
        },
    });
    createdUserIds.push(userId);
    return user;
}

// Helper to create a subject
async function createTestSubject({ name, description }) {
    const subjectId = crypto.randomUUID();
    const subject = await prisma.subject.create({
        data: {
            id: subjectId,
            name,
            description,
        },
    });
    createdSubjectIds.push(subjectId);
    return subject;
}

// Helper to create tutor profile & availability
async function setupTutorProfile({ userId, hourlyRateCoins = 50, isVerified = false, subjectId }) {
    const tutorProfile = await prisma.tutorProfile.create({
        data: {
            userId,
            bio: "Experienced tutor with deep subject expertise.",
            hourlyRateCoins,
            isVerified,
            subjects: {
                create: {
                    subjectId,
                },
            },
            availabilities: {
                create: {
                    dayOfWeek: 1, // Monday
                    startTime: new Date("1970-01-01T08:00:00Z"),
                    endTime: new Date("1970-01-01T20:00:00Z"),
                    timezone: "UTC",
                    isActive: true,
                },
            },
        },
    });
    return tutorProfile;
}

// Helper to calculate next Monday slot in UTC
function getNextMondaySlot(startHour = 10, durationHours = 1) {
    const now = new Date();
    const dayOfWeek = now.getUTCDay();
    const daysUntilNextMonday = ((1 - dayOfWeek + 7) % 7) || 7;
    const nextMonday = new Date(now);
    nextMonday.setUTCDate(now.getUTCDate() + daysUntilNextMonday);

    const startsAt = new Date(Date.UTC(
        nextMonday.getUTCFullYear(),
        nextMonday.getUTCMonth(),
        nextMonday.getUTCDate(),
        startHour,
        0,
        0,
        0
    ));

    const endsAt = new Date(Date.UTC(
        nextMonday.getUTCFullYear(),
        nextMonday.getUTCMonth(),
        nextMonday.getUTCDate(),
        startHour + durationHours,
        0,
        0,
        0
    ));

    return { startsAt, endsAt };
}

// HTTP Server wrapper for integration tests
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

async function runTests() {
    console.log("=== RUNNING TASK 1 REGRESSION & INTEGRATION TESTS ON TUTORHUB_TEST ===");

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
        // ====================================================================
        // GUARD 2: POST-CONNECTION LIVE POSTGRESQL ENGINE IDENTITY GUARD
        // ====================================================================
        const dbIdentity = await prisma.$queryRaw`
            SELECT current_database() as db_name, inet_server_port() as port;
        `;

        if (!dbIdentity || dbIdentity.length === 0) {
            throw new Error("FATAL ABORT: Failed to query PostgreSQL database identity.");
        }

        const liveDbName = dbIdentity[0].db_name;
        const livePort = Number(dbIdentity[0].port);

        if (liveDbName !== "tutorhub_test") {
            throw new Error(`FATAL ABORT: Connected database is "${liveDbName}". MUST be "tutorhub_test". Aborting.`);
        }
        if (livePort !== 5432) {
            throw new Error(`FATAL ABORT: Connected port is "${livePort}". MUST be 5432. Aborting.`);
        }

        console.log(`Guards Verified: Connected to "${liveDbName}" on port ${livePort}.\n`);

        await startHttpServer();

        // --------------------------------------------------------------------
        // Setup shared test entities
        // --------------------------------------------------------------------
        const testSubject = await createTestSubject({
            name: `Test Mathematics ${crypto.randomUUID().slice(0, 8)}`,
            description: "Mathematics for testing",
        });

        const unverifiedTutor = await createTestUser({
            name: "Unverified Tutor",
            email: `tutor.unverified.${crypto.randomUUID().slice(0, 8)}@test.com`,
            role: "TUTOR",
            isActive: true,
        });

        await setupTutorProfile({
            userId: unverifiedTutor.id,
            hourlyRateCoins: 60,
            isVerified: false, // EXPLICITLY UNVERIFIED
            subjectId: testSubject.id,
        });

        const activeStudent = await createTestUser({
            name: "Active Student",
            email: `student.active.${crypto.randomUUID().slice(0, 8)}@test.com`,
            role: "STUDENT",
            isActive: true,
        });

        const studentToken = jwt.sign(
            { sub: activeStudent.id, role: activeStudent.role },
            process.env.JWT_SECRET,
            { expiresIn: "1h" }
        );

        const { startsAt, endsAt } = getNextMondaySlot(10, 1);

        // --------------------------------------------------------------------
        // SCENARIOS 1, 2, 3: Unverified Tutor Booking, Status & Wallet Hold
        // --------------------------------------------------------------------
        try {
            const booking = await bookingService.createBooking(activeStudent.id, {
                tutorId: unverifiedTutor.id,
                subjectId: testSubject.id,
                startsAt: startsAt.toISOString(),
                endsAt: endsAt.toISOString(),
            });

            createdBookingIds.push(booking.id);

            // Test 1: Booking creation succeeded despite isVerified: false
            assert.ok(booking.id, "Booking should have a generated ID");
            assert.strictEqual(booking.tutorId, unverifiedTutor.id);
            recordPass("1. Active tutor with isVerified: false can be booked");

            // Test 2: Booking status is PENDING
            assert.strictEqual(booking.status, "PENDING", "Booking status must be PENDING");
            recordPass("2. Created booking has status PENDING");

            // Test 3: Wallet coins held
            const studentWallet = await prisma.wallet.findUnique({
                where: { userId: activeStudent.id },
            });
            assert.strictEqual(studentWallet.availableCoins, 940n, "Available coins should decrease by 60");
            assert.strictEqual(studentWallet.heldCoins, 60n, "Held coins should increase by 60");
            recordPass("3. Wallet coins are held correctly (available decremented, held incremented)");
        } catch (err) {
            recordFail("1/2/3. Booking creation with unverified tutor", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 4: Self-booking is rejected (Service & HTTP)
        // --------------------------------------------------------------------
        try {
            await assert.rejects(
                async () => {
                    await bookingService.createBooking(unverifiedTutor.id, {
                        tutorId: unverifiedTutor.id,
                        subjectId: testSubject.id,
                        startsAt: startsAt.toISOString(),
                        endsAt: endsAt.toISOString(),
                    });
                },
                (err) => err.statusCode === 400 && err.message.includes("yourself")
            );
            recordPass("4. Self-booking is still rejected with statusCode 400");
        } catch (err) {
            recordFail("4. Self-booking rejection", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 5: Inactive tutor booking is rejected
        // --------------------------------------------------------------------
        try {
            const inactiveTutor = await createTestUser({
                name: "Inactive Tutor",
                email: `inactive.tutor.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "TUTOR",
                isActive: false, // Inactive
            });

            await assert.rejects(
                async () => {
                    await bookingService.createBooking(activeStudent.id, {
                        tutorId: inactiveTutor.id,
                        subjectId: testSubject.id,
                        startsAt: startsAt.toISOString(),
                        endsAt: endsAt.toISOString(),
                    });
                },
                (err) => err.statusCode === 404 && err.message.includes("not active")
            );
            recordPass("5. Inactive tutor booking is still rejected with statusCode 404");
        } catch (err) {
            recordFail("5. Inactive tutor booking rejection", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 6: Invalid subject and availability checks
        // --------------------------------------------------------------------
        try {
            const otherSubject = await createTestSubject({
                name: `Other Subject ${crypto.randomUUID().slice(0, 8)}`,
                description: "Not taught by tutor",
            });

            // 6a. Subject not taught by tutor
            await assert.rejects(
                async () => {
                    await bookingService.createBooking(activeStudent.id, {
                        tutorId: unverifiedTutor.id,
                        subjectId: otherSubject.id,
                        startsAt: startsAt.toISOString(),
                        endsAt: endsAt.toISOString(),
                    });
                },
                (err) => err.statusCode === 400 && err.message.includes("not taught by this tutor")
            );

            // 6b. Slot outside availability (e.g. at 03:00 AM UTC)
            const badSlot = getNextMondaySlot(3, 1);
            await assert.rejects(
                async () => {
                    await bookingService.createBooking(activeStudent.id, {
                        tutorId: unverifiedTutor.id,
                        subjectId: testSubject.id,
                        startsAt: badSlot.startsAt.toISOString(),
                        endsAt: badSlot.endsAt.toISOString(),
                    });
                },
                (err) => err.statusCode === 400 && err.message.includes("available schedule")
            );

            recordPass("6. Invalid subject and availability checks still work as expected");
        } catch (err) {
            recordFail("6. Subject and availability checks", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 7: Insufficient wallet balance is rejected
        // --------------------------------------------------------------------
        try {
            const brokeStudent = await createTestUser({
                name: "Broke Student",
                email: `broke.student.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "STUDENT",
                isActive: true,
            });

            // Set balance to 0
            await prisma.wallet.update({
                where: { userId: brokeStudent.id },
                data: { availableCoins: 0n },
            });

            const slot7 = getNextMondaySlot(14, 1);
            await assert.rejects(
                async () => {
                    await bookingService.createBooking(brokeStudent.id, {
                        tutorId: unverifiedTutor.id,
                        subjectId: testSubject.id,
                        startsAt: slot7.startsAt.toISOString(),
                        endsAt: slot7.endsAt.toISOString(),
                    });
                },
                (err) => err.statusCode === 400 && err.message.includes("Insufficient coin balance")
            );
            recordPass("7. Insufficient wallet balance is still rejected with statusCode 400");
        } catch (err) {
            recordFail("7. Insufficient balance rejection", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 8: Active student public profile (HTTP 200, tutorProfile: null)
        // --------------------------------------------------------------------
        try {
            const res = await fetch(`${baseUrl}/api/users/${activeStudent.id}`);
            const json = await res.json();

            assert.strictEqual(res.status, 200, "Should return HTTP 200");
            assert.strictEqual(json.success, true);
            assert.strictEqual(json.message, "User profile retrieved successfully");
            assert.strictEqual(json.data.id, activeStudent.id);
            assert.strictEqual(json.data.name, activeStudent.name);
            assert.strictEqual(json.data.role, "STUDENT");
            assert.strictEqual(json.data.tutorProfile, null);
            assert.ok(json.data.createdAt, "createdAt should be present");
            recordPass("8. Active student public profile returns safe fields with tutorProfile: null");
        } catch (err) {
            recordFail("8. Active student public profile", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 9: Active tutor public profile (HTTP 200, safe tutorProfile)
        // --------------------------------------------------------------------
        try {
            const res = await fetch(`${baseUrl}/api/users/${unverifiedTutor.id}`);
            const json = await res.json();

            assert.strictEqual(res.status, 200, "Should return HTTP 200");
            assert.strictEqual(json.success, true);
            assert.strictEqual(json.data.id, unverifiedTutor.id);
            assert.strictEqual(json.data.role, "TUTOR");
            assert.ok(json.data.tutorProfile, "tutorProfile must exist");
            assert.strictEqual(json.data.tutorProfile.bio, "Experienced tutor with deep subject expertise.");
            assert.strictEqual(json.data.tutorProfile.hourlyRateCoins, 60);
            assert.strictEqual(json.data.tutorProfile.isVerified, undefined, "isVerified MUST NOT be exposed");
            assert.ok(Array.isArray(json.data.tutorProfile.subjects), "subjects must be an array");
            assert.strictEqual(json.data.tutorProfile.subjects[0].id, testSubject.id);
            recordPass("9. Active tutor public profile returns safe fields, omitting isVerified");
        } catch (err) {
            recordFail("9. Active tutor public profile", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 10: Admin profile returns 404 (Privacy Protection)
        // --------------------------------------------------------------------
        try {
            const adminUser = await createTestUser({
                name: "Admin User",
                email: `admin.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "ADMIN",
                isActive: true,
            });

            // HTTP Test
            const res = await fetch(`${baseUrl}/api/users/${adminUser.id}`);
            const json = await res.json();
            assert.strictEqual(res.status, 404, "HTTP status must be 404");
            assert.strictEqual(json.success, false);
            assert.strictEqual(json.message, "User not found");

            // Service Test
            await assert.rejects(
                async () => {
                    await userService.getUserById(adminUser.id);
                },
                (err) => err.statusCode === 404 && err.message === "User not found"
            );

            recordPass("10. Admin profile returns 404 'User not found' on public endpoint");
        } catch (err) {
            recordFail("10. Admin profile privacy", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 11: Inactive user returns 404
        // --------------------------------------------------------------------
        try {
            const inactiveStudent = await createTestUser({
                name: "Inactive Student",
                email: `inactive.student.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "STUDENT",
                isActive: false,
            });

            const res = await fetch(`${baseUrl}/api/users/${inactiveStudent.id}`);
            const json = await res.json();
            assert.strictEqual(res.status, 404, "HTTP status must be 404");
            assert.strictEqual(json.message, "User not found");

            recordPass("11. Inactive user returns 404 'User not found'");
        } catch (err) {
            recordFail("11. Inactive user check", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 12: Nonexistent UUID returns 404
        // --------------------------------------------------------------------
        try {
            const randomUuid = crypto.randomUUID();
            const res = await fetch(`${baseUrl}/api/users/${randomUuid}`);
            const json = await res.json();
            assert.strictEqual(res.status, 404, "HTTP status must be 404");
            assert.strictEqual(json.message, "User not found");

            recordPass("12. Nonexistent UUID returns 404 'User not found'");
        } catch (err) {
            recordFail("12. Nonexistent UUID", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 13: Malformed UUID returns HTTP 400 with validation field
        // --------------------------------------------------------------------
        try {
            const res = await fetch(`${baseUrl}/api/users/not-a-valid-uuid-12345`);
            const json = await res.json();

            assert.strictEqual(res.status, 400, "Malformed UUID must return HTTP 400");
            assert.strictEqual(json.success, false);
            assert.strictEqual(json.message, "Validation failed");
            assert.ok(Array.isArray(json.errors), "errors must be an array");
            assert.strictEqual(json.errors[0].field, "userId");
            assert.strictEqual(json.errors[0].message, "Invalid user ID format");

            recordPass("13. Malformed UUID returns HTTP 400 with validation error for field 'userId'");
        } catch (err) {
            recordFail("13. Malformed UUID validation", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 14: No private fields leak into public responses
        // --------------------------------------------------------------------
        try {
            const resStudent = await fetch(`${baseUrl}/api/users/${activeStudent.id}`);
            const studentJson = await resStudent.json();
            const resTutor = await fetch(`${baseUrl}/api/users/${unverifiedTutor.id}`);
            const tutorJson = await resTutor.json();

            const forbiddenKeys = [
                "email",
                "password",
                "passwordHash",
                "wallet",
                "availableCoins",
                "heldCoins",
                "googleAccount",
                "googleAccounts",
                "tokens",
                "updatedAt",
                "profileImagePublicId",
            ];

            for (const key of forbiddenKeys) {
                assert.strictEqual(studentJson.data[key], undefined, `Student response must not contain '${key}'`);
                assert.strictEqual(tutorJson.data[key], undefined, `Tutor response must not contain '${key}'`);
            }

            assert.strictEqual(tutorJson.data.tutorProfile.isVerified, undefined, "Tutor response must not leak isVerified");
            recordPass("14. No private fields (email, password, wallet, tokens, etc.) leak into public responses");
        } catch (err) {
            recordFail("14. Privacy and sensitive field leakage", err);
        }

        // --------------------------------------------------------------------
        // SCENARIO 15: Tutor missing TutorProfile produces data-integrity error (500)
        // --------------------------------------------------------------------
        try {
            const brokenTutor = await createTestUser({
                name: "Broken Tutor",
                email: `broken.tutor.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "TUTOR",
                isActive: true,
            });
            // Intentionally do NOT create TutorProfile record

            // Service test
            await assert.rejects(
                async () => {
                    await userService.getUserById(brokenTutor.id);
                },
                (err) => err.statusCode === 500 && err.message.includes("data integrity")
            );

            // HTTP integration test
            const res = await fetch(`${baseUrl}/api/users/${brokenTutor.id}`);
            assert.strictEqual(res.status, 500, "HTTP response must be 500");
            const json = await res.json();
            assert.strictEqual(json.success, false);

            recordPass("15. Tutor missing TutorProfile record produces a 500 data-integrity error");
        } catch (err) {
            recordFail("15. Data integrity error for missing TutorProfile", err);
        }

    } finally {
        const cleanupErrors = [];

        async function runCleanupStep(stepName, fn) {
            try {
                await fn();
            } catch (err) {
                console.error(`CLEANUP FAILURE in "${stepName}":`, err.message);
                cleanupErrors.push({ stepName, message: err.message });
            }
        }

        console.log("\nCleaning up test records from tutorhub_test...");

        // 1. Foreign-key ordered deletions
        if (createdBookingIds.length > 0) {
            await runCleanupStep("Delete notifications for test users", async () => {
                await prisma.notification.deleteMany({
                    where: { userId: { in: createdUserIds } },
                });
            });
            await runCleanupStep("Delete wallet transactions for test bookings", async () => {
                await prisma.walletTransaction.deleteMany({
                    where: { bookingId: { in: createdBookingIds } },
                });
            });
            await runCleanupStep("Delete test bookings", async () => {
                await prisma.booking.deleteMany({
                    where: { id: { in: createdBookingIds } },
                });
            });
        }

        if (createdUserIds.length > 0) {
            await runCleanupStep("Delete tutor availabilities", async () => {
                await prisma.tutorAvailability.deleteMany({
                    where: { tutor: { userId: { in: createdUserIds } } },
                });
            });
            await runCleanupStep("Delete tutor subjects", async () => {
                await prisma.tutorSubject.deleteMany({
                    where: { tutor: { userId: { in: createdUserIds } } },
                });
            });
            await runCleanupStep("Delete tutor profiles", async () => {
                await prisma.tutorProfile.deleteMany({
                    where: { userId: { in: createdUserIds } },
                });
            });
            await runCleanupStep("Delete user wallets", async () => {
                await prisma.wallet.deleteMany({
                    where: { userId: { in: createdUserIds } },
                });
            });
            await runCleanupStep("Delete users", async () => {
                await prisma.user.deleteMany({
                    where: { id: { in: createdUserIds } },
                });
            });
        }

        if (createdSubjectIds.length > 0) {
            await runCleanupStep("Delete test subjects", async () => {
                await prisma.subject.deleteMany({
                    where: { id: { in: createdSubjectIds } },
                });
            });
        }

        // 2. Post-cleanup verification of absence
        await runCleanupStep("Verify zero remaining test bookings", async () => {
            const count = await prisma.booking.count({
                where: { id: { in: createdBookingIds } },
            });
            if (count > 0) {
                throw new Error(`Data leakage: ${count} test bookings still exist`);
            }
        });

        await runCleanupStep("Verify zero remaining test users", async () => {
            const count = await prisma.user.count({
                where: { id: { in: createdUserIds } },
            });
            if (count > 0) {
                throw new Error(`Data leakage: ${count} test users still exist`);
            }
        });

        await runCleanupStep("Verify zero remaining test subjects", async () => {
            const count = await prisma.subject.count({
                where: { id: { in: createdSubjectIds } },
            });
            if (count > 0) {
                throw new Error(`Data leakage: ${count} test subjects still exist`);
            }
        });

        // 3. Guaranteed resource teardown (HTTP server and Prisma disconnect)
        try {
            await stopHttpServer();
        } catch (serverErr) {
            console.error("Failed to stop HTTP test server:", serverErr.message);
            cleanupErrors.push({ stepName: "stopHttpServer", message: serverErr.message });
        }

        try {
            await prisma.$disconnect();
        } catch (disconnectErr) {
            console.error("Failed to disconnect Prisma client:", disconnectErr.message);
            cleanupErrors.push({ stepName: "prisma.$disconnect", message: disconnectErr.message });
        }

        if (cleanupErrors.length > 0) {
            console.error(`\nCRITICAL: Teardown encountered ${cleanupErrors.length} failure(s):`);
            for (const item of cleanupErrors) {
                console.error(`  - [${item.stepName}]: ${item.message}`);
            }
        } else {
            console.log("Teardown verified: All seeded test records cleanly removed.");
        }

        console.log("\n=======================================================");
        console.log(`TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED (TOTAL: ${passedCount + failedCount})`);
        console.log("=======================================================");

        if (failedCount > 0 || cleanupErrors.length > 0) {
            process.exit(1);
        }
    }
}

runTests().catch((err) => {
    console.error("FATAL TEST RUN ERROR:", err);
    process.exit(1);
});
