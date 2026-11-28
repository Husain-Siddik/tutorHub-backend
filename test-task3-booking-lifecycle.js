/**
 * Task 3 Comprehensive Integration & Safety Test Suite: Booking Lifecycle & Automatic Expiration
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

// Set required environment variables for test
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-32-bytes-long!";
process.env.NODE_ENV = "test";

const prisma = require("./src/config/db");
const app = require("./src/app");
const jwt = require("jsonwebtoken");
const bookingService = require("./src/modules/booking/booking.service");
const {
    runWorkerTick,
    startBookingExpirationWorker,
    stopBookingExpirationWorker,
    getWorkerStatus,
} = require("./src/modules/booking/booking.worker");

// Tracking arrays for clean teardown
const createdUserIds = [];
const createdSubjectIds = [];
const createdBookingIds = [];

// Helper to sign JWT for test users
function generateTestToken(user) {
    return jwt.sign(
        { sub: user.id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: "1h" }
    );
}

// Helper to create a user, wallet, and optionally tutorProfile with subject & availability
async function createTestUser({
    name,
    email,
    role = "STUDENT",
    hourlyRateCoins = 100,
    availableCoins = 1000n,
    heldCoins = 0n,
}) {
    const userId = crypto.randomUUID();

    const user = await prisma.user.create({
        data: {
            id: userId,
            name,
            email,
            password: "hashedPassword123!",
            role,
            isActive: true,
            wallet: {
                create: {
                    availableCoins,
                    heldCoins,
                },
            },
            ...(role === "TUTOR" && {
                tutorProfile: {
                    create: {
                        hourlyRateCoins,
                        bio: "Experienced test tutor",
                        isVerified: true,
                    },
                },
            }),
        },
        include: {
            wallet: true,
            tutorProfile: true,
        },
    });

    createdUserIds.push(userId);

    if (role === "TUTOR") {
        // Create a subject
        const subject = await prisma.subject.create({
            data: {
                name: `Subject_${crypto.randomUUID().slice(0, 8)}`,
                description: "Test Subject",
            },
        });
        createdSubjectIds.push(subject.id);

        // Link subject to tutor
        await prisma.tutorSubject.create({
            data: {
                tutorId: user.tutorProfile.id,
                subjectId: subject.id,
            },
        });

        // Add 7-day availability slots
        for (let day = 0; day <= 6; day++) {
            await prisma.tutorAvailability.create({
                data: {
                    tutorId: user.tutorProfile.id,
                    dayOfWeek: day,
                    startTime: new Date("1970-01-01T00:00:00Z"),
                    endTime: new Date("1970-01-01T23:59:00Z"),
                    timezone: "UTC",
                    isActive: true,
                },
            });
        }

        user.subjectId = subject.id;
    }

    return user;
}

// Helper to create a test booking in database with proper wallet balance & ledger hold
async function createTestBookingRecord({
    studentId,
    tutorId,
    subjectId,
    startsAt,
    endsAt,
    durationMinutes = 60,
    hourlyRateCoins = 100,
    totalCoins = 100n,
    status = "PENDING",
    setupWalletHold = true,
}) {
    const bookingId = crypto.randomUUID();

    // 1. Create the booking record first so foreign key constraints are satisfied
    const booking = await prisma.booking.create({
        data: {
            id: bookingId,
            studentId,
            tutorId,
            subjectId,
            startsAt,
            endsAt,
            durationMinutes,
            hourlyRateCoins,
            totalCoins,
            status,
        },
    });

    createdBookingIds.push(bookingId);

    // 2. Setup wallet hold if requested
    if (setupWalletHold) {
        await prisma.wallet.update({
            where: { userId: studentId },
            data: {
                availableCoins: { decrement: totalCoins },
                heldCoins: { increment: totalCoins },
            },
        });

        const studentWallet = await prisma.wallet.findUnique({
            where: { userId: studentId },
            select: { id: true },
        });

        // Record BOOKING_HOLD ledger entry
        await prisma.walletTransaction.create({
            data: {
                walletId: studentWallet.id,
                bookingId,
                type: "BOOKING_HOLD",
                availableDelta: -totalCoins,
                heldDelta: totalCoins,
                idempotencyKey: `booking_hold_${bookingId}`,
                createdBy: studentId,
                note: "Coins placed on hold for test booking",
            },
        });
    }

    return booking;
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

        await safeStep("Delete Wallet Transactions", () =>
            prisma.walletTransaction.deleteMany({
                where: {
                    OR: [
                        { bookingId: { in: createdBookingIds } },
                        { createdBy: { in: createdUserIds } },
                    ],
                },
            })
        );

        await safeStep("Delete Reviews", () =>
            prisma.review.deleteMany({
                where: { bookingId: { in: createdBookingIds } },
            })
        );

        await safeStep("Delete Bookings", () =>
            prisma.booking.deleteMany({
                where: { id: { in: createdBookingIds } },
            })
        );
    }

    if (createdUserIds.length > 0) {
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

        await safeStep("Delete Subjects", () =>
            prisma.subject.deleteMany({
                where: { id: { in: createdSubjectIds } },
            })
        );

        await safeStep("Delete Wallets", () =>
            prisma.wallet.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Tutor Profiles", () =>
            prisma.tutorProfile.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Users", () =>
            prisma.user.deleteMany({
                where: { id: { in: createdUserIds } },
            })
        );
    }

    // Verify 0 remaining records
    if (createdBookingIds.length > 0) {
        const remainingBookings = await prisma.booking.count({
            where: { id: { in: createdBookingIds } },
        });
        assert.strictEqual(remainingBookings, 0, "All test bookings must be deleted");
    }

    if (createdUserIds.length > 0) {
        const remainingUsers = await prisma.user.count({
            where: { id: { in: createdUserIds } },
        });
        assert.strictEqual(remainingUsers, 0, "All test users must be deleted");
    }

    if (errors.length > 0) {
        console.error("Cleanup encountered errors:\n" + errors.join("\n"));
        throw new Error("Teardown failed");
    }

    console.log("Teardown verified: All seeded test records cleanly removed.");
}

async function runTests() {
    console.log("=== RUNNING TASK 3 BOOKING LIFECYCLE & AUTOMATIC EXPIRATION TESTS ON TUTORHUB_TEST ===");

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
            throw new Error(`FATAL ABORT: Live database name is "${liveDbName}". MUST be "tutorhub_test".`);
        }

        if (livePort !== 5432) {
            throw new Error(`FATAL ABORT: Live PostgreSQL port is ${livePort}. MUST be 5432.`);
        }

        console.log(`Guards Verified: Connected to "${liveDbName}" on port ${livePort}.\n`);

        // ====================================================================
        // SCENARIOS 1, 2, 3: Automatic Expiration, Release, and Ledger Record
        // ====================================================================
        const student1 = await createTestUser({
            name: "Student One",
            email: `student1_${Date.now()}@example.com`,
            role: "STUDENT",
            availableCoins: 1000n,
        });

        const tutor1 = await createTestUser({
            name: "Tutor One",
            email: `tutor1_${Date.now()}@example.com`,
            role: "TUTOR",
            hourlyRateCoins: 150,
        });

        // Seed a stale PENDING booking whose startsAt is 10 minutes in the past
        const pastStart1 = new Date(Date.now() - 10 * 60000);
        const pastEnd1 = new Date(Date.now() - 5 * 60000);
        const booking1 = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: pastStart1,
            endsAt: pastEnd1,
            totalCoins: 150n,
            status: "PENDING",
            setupWalletHold: true,
        });

        // Verify initial held state
        const initialWallet1 = await prisma.wallet.findUnique({ where: { userId: student1.id } });
        assert.strictEqual(initialWallet1.availableCoins, 850n);
        assert.strictEqual(initialWallet1.heldCoins, 150n);

        // Run batch expiration
        const batchResult1 = await bookingService.expirePendingBookings({ batchSize: 10 });
        assert(batchResult1.expiredCount >= 1, "At least 1 booking must be expired");

        // Check Scenario 1: Booking status is EXPIRED
        const expiredBooking1 = await prisma.booking.findUnique({ where: { id: booking1.id } });
        assert.strictEqual(expiredBooking1.status, "EXPIRED");
        assert(expiredBooking1.respondedAt instanceof Date, "respondedAt must be populated");
        recordPass("1. Expired PENDING booking is automatically processed (status = EXPIRED)");

        // Check Scenario 2: Released coins
        const finalWallet1 = await prisma.wallet.findUnique({ where: { userId: student1.id } });
        assert.strictEqual(finalWallet1.availableCoins, 1000n);
        assert.strictEqual(finalWallet1.heldCoins, 0n);
        recordPass("2. Expired booking releases held coins correctly (available: 1000, held: 0)");

        // Check Scenario 3: RELEASE ledger entry
        const releaseTxn1 = await prisma.walletTransaction.findUnique({
            where: { idempotencyKey: `booking_release_${booking1.id}` },
        });
        assert(releaseTxn1 !== null, "RELEASE ledger entry must exist");
        assert.strictEqual(releaseTxn1.type, "BOOKING_RELEASE");
        assert.strictEqual(releaseTxn1.availableDelta, 150n);
        assert.strictEqual(releaseTxn1.heldDelta, -150n);
        recordPass("3. RELEASE ledger entry is created with exact deltas (+150 available, -150 held)");

        // ====================================================================
        // SCENARIO 4: Booking cannot be expired twice
        // ====================================================================
        try {
            await bookingService.expireSingleBooking(booking1.id);
            assert.fail("Expiring already EXPIRED booking must throw an error");
        } catch (err) {
            assert.strictEqual(err.statusCode, 409);
            assert(err.message.includes("Cannot expire booking because current status is EXPIRED"));
        }

        // Verify wallet remains unchanged
        const unchangedWallet1 = await prisma.wallet.findUnique({ where: { userId: student1.id } });
        assert.strictEqual(unchangedWallet1.availableCoins, 1000n);
        assert.strictEqual(unchangedWallet1.heldCoins, 0n);
        recordPass("4. Booking cannot be expired twice (HTTP 409, balance untouched)");

        // ====================================================================
        // SCENARIO 5: Concurrent expiration attempts release coins exactly once
        // ====================================================================
        const student2 = await createTestUser({
            name: "Student Two",
            email: `student2_${Date.now()}@example.com`,
            role: "STUDENT",
            availableCoins: 1000n,
        });

        const pastStart2 = new Date(Date.now() - 15 * 60000);
        const pastEnd2 = new Date(Date.now() - 5 * 60000);
        const booking2 = await createTestBookingRecord({
            studentId: student2.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: pastStart2,
            endsAt: pastEnd2,
            totalCoins: 200n,
            status: "PENDING",
            setupWalletHold: true,
        });

        // Launch 10 simultaneous expiration requests
        const concurrentResults = await Promise.allSettled(
            Array.from({ length: 10 }, () => bookingService.expireSingleBooking(booking2.id))
        );

        const fulfilled = concurrentResults.filter((r) => r.status === "fulfilled");
        const rejected = concurrentResults.filter((r) => r.status === "rejected");

        assert.strictEqual(fulfilled.length, 1, "Exactly one expiration must succeed");
        assert.strictEqual(rejected.length, 9, "Remaining 9 attempts must be rejected with 409");
        for (const rej of rejected) {
            assert.strictEqual(rej.reason.statusCode, 409);
        }

        // Verify student wallet has exactly 1 release
        const wallet2 = await prisma.wallet.findUnique({ where: { userId: student2.id } });
        assert.strictEqual(wallet2.availableCoins, 1000n);
        assert.strictEqual(wallet2.heldCoins, 0n);

        const releaseTxnCount2 = await prisma.walletTransaction.count({
            where: { bookingId: booking2.id, type: "BOOKING_RELEASE" },
        });
        assert.strictEqual(releaseTxnCount2, 1, "Exactly 1 BOOKING_RELEASE ledger record");
        recordPass("5. Concurrent expiration attempts release coins exactly once (1 success, 9 409s)");

        // ====================================================================
        // SCENARIO 6: REJECTED booking releases 100% of held coins
        // ====================================================================
        const futureStart3 = new Date(Date.now() + 24 * 3600000);
        const futureEnd3 = new Date(Date.now() + 25 * 3600000);
        const booking3 = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: futureStart3,
            endsAt: futureEnd3,
            totalCoins: 100n,
            status: "PENDING",
            setupWalletHold: true,
        });

        // Reject booking
        const rejectedBooking3 = await bookingService.rejectBooking(tutor1.id, booking3.id);
        assert.strictEqual(rejectedBooking3.status, "REJECTED");

        const wallet1AfterReject = await prisma.wallet.findUnique({ where: { userId: student1.id } });
        assert.strictEqual(wallet1AfterReject.availableCoins, 1000n);
        assert.strictEqual(wallet1AfterReject.heldCoins, 0n);

        const rejectTxn = await prisma.walletTransaction.findUnique({
            where: { idempotencyKey: `booking_release_${booking3.id}` },
        });
        assert(rejectTxn !== null);
        assert.strictEqual(rejectTxn.type, "BOOKING_RELEASE");
        recordPass("6. REJECTED booking releases 100% of held coins");

        // ====================================================================
        // SCENARIO 7: CANCELLED booking follows existing refund rules
        // ====================================================================
        const booking4 = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: futureStart3,
            endsAt: futureEnd3,
            totalCoins: 100n,
            status: "PENDING",
            setupWalletHold: true,
        });

        // Student cancels pending booking
        const cancelledBooking4 = await bookingService.cancelBooking(
            student1.id,
            "STUDENT",
            booking4.id,
            "No longer needed"
        );
        assert.strictEqual(cancelledBooking4.status, "CANCELLED");

        const wallet1AfterCancel = await prisma.wallet.findUnique({ where: { userId: student1.id } });
        assert.strictEqual(wallet1AfterCancel.availableCoins, 1000n);
        assert.strictEqual(wallet1AfterCancel.heldCoins, 0n);

        // Cannot cancel again
        try {
            await bookingService.cancelBooking(student1.id, "STUDENT", booking4.id, "Second cancel");
            assert.fail("Cancelling already CANCELLED booking must throw 400");
        } catch (err) {
            assert.strictEqual(err.statusCode, 400);
        }
        recordPass("7. CANCELLED booking releases held coins and prevents repeat cancellation");

        // ====================================================================
        // SCENARIO 8: ACCEPTED booking cannot be expired
        // ====================================================================
        const booking5 = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: pastStart1,
            endsAt: pastEnd1,
            totalCoins: 100n,
            status: "ACCEPTED",
            setupWalletHold: true,
        });

        try {
            await bookingService.expireSingleBooking(booking5.id);
            assert.fail("Expiring ACCEPTED booking must throw 409");
        } catch (err) {
            assert.strictEqual(err.statusCode, 409);
            assert(err.message.includes("Cannot expire booking because current status is ACCEPTED"));
        }
        recordPass("8. ACCEPTED booking cannot be expired (HTTP 409)");

        // ====================================================================
        // SCENARIO 9: COMPLETED booking cannot be cancelled or rejected
        // ====================================================================
        const booking6 = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: pastStart1,
            endsAt: pastEnd1,
            totalCoins: 100n,
            status: "COMPLETED",
            setupWalletHold: false,
        });

        try {
            await bookingService.cancelBooking(student1.id, "STUDENT", booking6.id, "Try cancel");
            assert.fail("Cancelling COMPLETED booking must throw 400");
        } catch (err) {
            assert.strictEqual(err.statusCode, 400);
            assert(err.message.includes("completed booking cannot be cancelled"));
        }

        try {
            await bookingService.rejectBooking(tutor1.id, booking6.id);
            assert.fail("Rejecting COMPLETED booking must throw 409");
        } catch (err) {
            assert.strictEqual(err.statusCode, 409);
            assert(err.message.includes("Cannot reject booking because it is already COMPLETED"));
        }
        recordPass("9. COMPLETED booking cannot be cancelled (HTTP 400) or rejected (HTTP 409)");

        // ====================================================================
        // SCENARIOS 10, 11: Completion captures held coins & credits tutor earnings
        // ====================================================================
        const student3 = await createTestUser({
            name: "Student Three",
            email: `student3_${Date.now()}@example.com`,
            role: "STUDENT",
            availableCoins: 1000n,
        });

        const tutor2 = await createTestUser({
            name: "Tutor Two",
            email: `tutor2_${Date.now()}@example.com`,
            role: "TUTOR",
            hourlyRateCoins: 250,
            availableCoins: 0n,
        });

        // Seed ACCEPTED booking where endsAt has passed
        const pastStart3 = new Date(Date.now() - 120 * 60000);
        const pastEnd3 = new Date(Date.now() - 60 * 60000);
        const booking7 = await createTestBookingRecord({
            studentId: student3.id,
            tutorId: tutor2.id,
            subjectId: tutor2.subjectId,
            startsAt: pastStart3,
            endsAt: pastEnd3,
            totalCoins: 250n,
            status: "ACCEPTED",
            setupWalletHold: true,
        });

        // Tutor completes booking
        const completedBooking7 = await bookingService.completeBooking(tutor2.id, "TUTOR", booking7.id);
        assert.strictEqual(completedBooking7.status, "COMPLETED");

        // Check Scenario 10: Student held coins captured
        const student3Wallet = await prisma.wallet.findUnique({ where: { userId: student3.id } });
        assert.strictEqual(student3Wallet.availableCoins, 750n);
        assert.strictEqual(student3Wallet.heldCoins, 0n);

        const captureTxn = await prisma.walletTransaction.findUnique({
            where: { idempotencyKey: `booking_capture_${booking7.id}` },
        });
        assert(captureTxn !== null);
        assert.strictEqual(captureTxn.type, "BOOKING_CAPTURE");
        assert.strictEqual(captureTxn.heldDelta, -250n);
        recordPass("10. Successful completion captures student held coins");

        // Check Scenario 11: Tutor received earnings
        const tutor2Wallet = await prisma.wallet.findUnique({ where: { userId: tutor2.id } });
        assert.strictEqual(tutor2Wallet.availableCoins, 250n);
        assert.strictEqual(tutor2Wallet.heldCoins, 0n);

        const earningTxn = await prisma.walletTransaction.findUnique({
            where: { idempotencyKey: `tutor_earning_${booking7.id}` },
        });
        assert(earningTxn !== null);
        assert.strictEqual(earningTxn.type, "TUTOR_EARNING");
        assert.strictEqual(earningTxn.availableDelta, 250n);
        recordPass("11. Tutor receives correct earnings in available balance (+250 coins)");

        // ====================================================================
        // SCENARIO 12: Duplicate completion does not create duplicate earnings
        // ====================================================================
        try {
            await bookingService.completeBooking(tutor2.id, "TUTOR", booking7.id);
            assert.fail("Completing already COMPLETED booking must throw 400");
        } catch (err) {
            assert.strictEqual(err.statusCode, 400);
            assert(err.message.includes("Cannot complete booking because current status is COMPLETED"));
        }

        const tutor2WalletAfterDuplicate = await prisma.wallet.findUnique({ where: { userId: tutor2.id } });
        assert.strictEqual(tutor2WalletAfterDuplicate.availableCoins, 250n);
        recordPass("12. Duplicate completion does not create duplicate earnings (HTTP 400)");

        // ====================================================================
        // SCENARIO 13: Invalid lifecycle transitions are rejected
        // ====================================================================
        // EXPIRED booking:
        // - Cannot accept (409)
        try {
            await bookingService.acceptBooking(tutor1.id, booking1.id);
            assert.fail("Accepting EXPIRED booking must throw 409");
        } catch (err) {
            assert.strictEqual(err.statusCode, 409);
        }

        // - Cannot reject (409)
        try {
            await bookingService.rejectBooking(tutor1.id, booking1.id);
            assert.fail("Rejecting EXPIRED booking must throw 409");
        } catch (err) {
            assert.strictEqual(err.statusCode, 409);
        }

        // - Cannot cancel (400)
        try {
            await bookingService.cancelBooking(student1.id, "STUDENT", booking1.id, "cancel expired");
            assert.fail("Cancelling EXPIRED booking must throw 400");
        } catch (err) {
            assert.strictEqual(err.statusCode, 400);
        }

        // - Cannot complete (400)
        try {
            await bookingService.completeBooking(tutor1.id, "TUTOR", booking1.id);
            assert.fail("Completing EXPIRED booking must throw 400");
        } catch (err) {
            assert.strictEqual(err.statusCode, 400);
        }

        // PENDING booking cannot be completed (must be ACCEPTED first)
        const futureBooking = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: futureStart3,
            endsAt: futureEnd3,
            totalCoins: 50n,
            status: "PENDING",
            setupWalletHold: false,
        });

        try {
            await bookingService.completeBooking(tutor1.id, "TUTOR", futureBooking.id);
            assert.fail("Completing PENDING booking must throw 400");
        } catch (err) {
            assert.strictEqual(err.statusCode, 400);
        }
        recordPass("13. Invalid lifecycle transitions are rejected cleanly with appropriate status codes");

        // ====================================================================
        // SCENARIO 14: Insufficient or inconsistent held balance causes transaction rollback
        // ====================================================================
        const student4 = await createTestUser({
            name: "Student Four",
            email: `student4_${Date.now()}@example.com`,
            role: "STUDENT",
            availableCoins: 500n,
            heldCoins: 50n, // Intentionally insufficient (booking needs 200n)
        });

        const bookingCorrupted = await createTestBookingRecord({
            studentId: student4.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: pastStart1,
            endsAt: pastEnd1,
            totalCoins: 200n,
            status: "PENDING",
            setupWalletHold: false, // Don't add to heldCoins so heldCoins stays 50n < 200n
        });

        try {
            await bookingService.expireSingleBooking(bookingCorrupted.id);
            assert.fail("Expiring with insufficient held balance must throw 409");
        } catch (err) {
            assert.strictEqual(err.statusCode, 409);
            assert(err.message.includes("Cannot release coins: held balance is insufficient"));
        }

        // Verify rollback: booking is STILL PENDING and wallet heldCoins is STILL 50n
        const bookingAfterRollback = await prisma.booking.findUnique({ where: { id: bookingCorrupted.id } });
        assert.strictEqual(bookingAfterRollback.status, "PENDING");

        const wallet4AfterRollback = await prisma.wallet.findUnique({ where: { userId: student4.id } });
        assert.strictEqual(wallet4AfterRollback.heldCoins, 50n);
        assert.strictEqual(wallet4AfterRollback.availableCoins, 500n);
        recordPass("14. Insufficient held balance causes transaction rollback (booking remains PENDING)");

        // ====================================================================
        // SCENARIO 15: Wallet balance invariant remains intact
        // ====================================================================
        const allWallets = await prisma.wallet.findMany({
            where: { userId: { in: createdUserIds } },
        });

        for (const w of allWallets) {
            assert(w.availableCoins >= 0n, `Wallet ${w.id} availableCoins must be >= 0`);
            assert(w.heldCoins >= 0n, `Wallet ${w.id} heldCoins must be >= 0`);
        }
        recordPass("15. Wallet balance invariant remains intact across all test accounts");

        // ====================================================================
        // SCENARIO 16: Worker handles a batch containing both successful and failed bookings
        // ====================================================================
        // Seed 2 valid stale bookings for student1
        const bookingBatch1 = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: pastStart1,
            endsAt: pastEnd1,
            totalCoins: 50n,
            status: "PENDING",
            setupWalletHold: true,
        });

        const bookingBatch2 = await createTestBookingRecord({
            studentId: student1.id,
            tutorId: tutor1.id,
            subjectId: tutor1.subjectId,
            startsAt: pastStart1,
            endsAt: pastEnd1,
            totalCoins: 50n,
            status: "PENDING",
            setupWalletHold: true,
        });

        // Run worker tick
        // Note: bookingCorrupted from Scenario 14 is still in DB and will fail,
        // while bookingBatch1 and bookingBatch2 must succeed!
        const workerResult = await runWorkerTick({ batchSize: 20 });
        assert(workerResult.expiredCount >= 2, "Both valid bookings must expire successfully");
        assert(workerResult.failedCount >= 1, "Corrupted booking must report failure");
        assert(workerResult.errors.length >= 1, "Errors array must record failure details");

        const batchBooking1InDb = await prisma.booking.findUnique({ where: { id: bookingBatch1.id } });
        const batchBooking2InDb = await prisma.booking.findUnique({ where: { id: bookingBatch2.id } });
        assert.strictEqual(batchBooking1InDb.status, "EXPIRED");
        assert.strictEqual(batchBooking2InDb.status, "EXPIRED");
        recordPass("16. Worker handles batch containing both successful and failed bookings without aborting");

        // ====================================================================
        // SCENARIO 17: Repeated worker execution does not duplicate ledger entries
        // ====================================================================
        const repeatWorkerResult = await runWorkerTick({ batchSize: 20 });
        assert.strictEqual(repeatWorkerResult.expiredCount, 0, "No new bookings expired on second run");

        // Verify exact count of release transactions for batchBooking1
        const batch1ReleaseCount = await prisma.walletTransaction.count({
            where: { bookingId: bookingBatch1.id, type: "BOOKING_RELEASE" },
        });
        assert.strictEqual(batch1ReleaseCount, 1, "Exactly one release transaction exists");
        recordPass("17. Repeated worker execution does not duplicate ledger entries");

        // ====================================================================
        // SCENARIO 18: Background Worker Lifecycle & Mutex Guard
        // ====================================================================
        assert.strictEqual(getWorkerStatus().isActive, false, "Worker should not be active initially");

        startBookingExpirationWorker(500);
        assert.strictEqual(getWorkerStatus().isActive, true, "Worker is active after start");

        // Stop worker gracefully
        await stopBookingExpirationWorker();
        assert.strictEqual(getWorkerStatus().isActive, false, "Worker is inactive after stop");
        recordPass("18. Background worker start, stop, and status lifecycle verified");

    } catch (error) {
        recordFail("Unhandled Exception in Test Execution", error);
    } finally {
        // Teardown
        try {
            await cleanupAllTestRecords();
        } catch (cleanupErr) {
            console.error("CRITICAL: Teardown cleanup failed:", cleanupErr.message);
            failedCount++;
        }
        await prisma.$disconnect();
    }

    console.log("\n=======================================================");
    console.log(`TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED (TOTAL: ${passedCount + failedCount})`);
    console.log("=======================================================\n");

    if (failedCount > 0) {
        process.exit(1);
    }
}

runTests();
