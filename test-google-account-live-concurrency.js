/**
 * Standalone Live PostgreSQL Unique Constraint Concurrency Test
 * Target Database: tutorhub_test ONLY
 */
const assert = require("assert");
const crypto = require("crypto");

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

// Mock environment variables for offline test
process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || "http://localhost:5000/api/google/callback";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-32-bytes-long!";
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "01234567890123456789012345678901";

// Import shared Prisma singleton and googleService AFTER Guard 1 passes
const prisma = require("./src/config/db");
const googleService = require("./src/modules/google/google.service");

// Array tracking exact UUIDs created during this execution
const createdUserIds = [];

async function runLiveConcurrencyTest() {
    console.log("=== RUNNING LIVE POSTGRESQL GOOGLE_SUB UNIQUE CONSTRAINT TEST ===");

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
            throw new Error(`FATAL ABORT: Live PostgreSQL current_database() is "${liveDbName}". MUST be strictly "tutorhub_test". Aborting.`);
        }

        if (livePort !== 5432) {
            throw new Error(`FATAL ABORT: Live PostgreSQL port is "${livePort}". MUST be strictly 5432. Aborting.`);
        }

        console.log(`[DUAL GUARD PASSED] Verified Live Target Database: "${liveDbName}" on port ${livePort}`);

        // 1. Create two real tutor records in PostgreSQL
        const tutor1 = await prisma.user.create({
            data: {
                name: "Live Tutor 1",
                email: `live_tutor1_${crypto.randomUUID()}@tutorhub.local`,
                password: "dummy_hashed_password",
                role: "TUTOR",
                isActive: true,
            },
        });
        createdUserIds.push(tutor1.id);

        const tutor2 = await prisma.user.create({
            data: {
                name: "Live Tutor 2",
                email: `live_tutor2_${crypto.randomUUID()}@tutorhub.local`,
                password: "dummy_hashed_password",
                role: "TUTOR",
                isActive: true,
            },
        });
        createdUserIds.push(tutor2.id);

        console.log(`Created 2 real test tutors: ${tutor1.id}, ${tutor2.id}`);

        // 2. Genuinely concurrent race condition on live PostgreSQL
        const raceSub = `live_sub_race_${crypto.randomUUID()}`;
        const validScopes = "openid email https://www.googleapis.com/auth/calendar.events";

        console.log(`Executing concurrent saveGoogleAccount() calls for googleSub: "${raceSub}"...`);

        const raceAttempts = await Promise.all([
            googleService
                .saveGoogleAccount(tutor1.id, "tutor1@gmail.com", raceSub, {
                    refresh_token: "ref_live_1",
                    scope: validScopes,
                })
                .then(
                    (acc) => ({ success: true, tutorId: tutor1.id, account: acc }),
                    (err) => ({ success: false, tutorId: tutor1.id, statusCode: err.statusCode, message: err.message, code: err.code })
                ),
            googleService
                .saveGoogleAccount(tutor2.id, "tutor2@gmail.com", raceSub, {
                    refresh_token: "ref_live_2",
                    scope: validScopes,
                })
                .then(
                    (acc) => ({ success: true, tutorId: tutor2.id, account: acc }),
                    (err) => ({ success: false, tutorId: tutor2.id, statusCode: err.statusCode, message: err.message, code: err.code })
                ),
        ]);

        const successes = raceAttempts.filter((r) => r.success);
        const failures = raceAttempts.filter((r) => !r.success);

        console.log("Race results:", {
            successes: successes.map((s) => ({ tutorId: s.tutorId, email: s.account.googleEmail })),
            failures: failures.map((f) => ({ tutorId: f.tutorId, statusCode: f.statusCode, message: f.message })),
        });

        assert.strictEqual(successes.length, 1, "Exactly one live concurrent transaction must succeed");
        assert.strictEqual(failures.length, 1, "The competing live transaction must hit PostgreSQL unique constraint and fail");
        assert.strictEqual(failures[0].statusCode, 409, "Competing transaction must receive HTTP 409 Conflict");
        assert.ok(
            failures[0].message.includes("already connected to another tutor profile"),
            "Error message must indicate conflict"
        );

        // 3. Confirm directly in PostgreSQL via raw SQL that exactly ONE record exists for this googleSub
        const rawCheck = await prisma.$queryRaw`
            SELECT id, user_id, google_sub, google_email, connected_at
            FROM google_accounts
            WHERE google_sub = ${raceSub};
        `;

        assert.strictEqual(rawCheck.length, 1, "PostgreSQL must store exactly one record for this google_sub");
        assert.strictEqual(rawCheck[0].google_sub, raceSub);
        assert.strictEqual(rawCheck[0].user_id, successes[0].tutorId);

        console.log("PostgreSQL verified row count:", rawCheck.length);
        console.log("PostgreSQL verified winner:", rawCheck[0].user_id);
        console.log("✔ LIVE PostgreSQL uq_google_accounts_google_sub unique constraint verified under concurrency!");
    } finally {
        // Robust cleanup: clean up only records created by this test
        try {
            if (createdUserIds.length > 0) {
                try {
                    await prisma.googleAccount.deleteMany({
                        where: { userId: { in: createdUserIds } },
                    });
                } catch (err) {
                    console.error("Cleanup Error: Failed to delete GoogleAccount records:", err.message);
                    process.exitCode = 1;
                }

                try {
                    await prisma.user.deleteMany({
                        where: { id: { in: createdUserIds } },
                    });
                } catch (err) {
                    console.error("Cleanup Error: Failed to delete User records:", err.message);
                    process.exitCode = 1;
                }
            }
        } finally {
            try {
                await prisma.$disconnect();
            } catch (err) {
                console.error("Cleanup Error: Failed to disconnect Prisma client:", err.message);
                process.exitCode = 1;
            }
        }
    }
}

runLiveConcurrencyTest().catch((err) => {
    console.error("Live concurrency test execution failed:", err.message);
    process.exit(1);
});
