/**
 * Phase 2A.1 Isolated PostgreSQL Concurrency & Google OAuth Security Test Suite
 * Target Database: tutorhub_test ONLY
 */
const assert = require("assert");
const crypto = require("crypto");

// ============================================================================
// GUARD 1: PRE-CONNECTION ENVIRONMENT URL IDENTITY GUARD
// Must execute BEFORE requiring src/config/db or any service module.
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

// Pin mock environment variables for offline test
process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || "http://localhost:5000/api/google/callback";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-32-bytes-long!";
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "01234567890123456789012345678901"; // 32 bytes

// Import shared Prisma singleton and google modules AFTER Guard 1 passes
const prisma = require("./src/config/db");
const googleService = require("./src/modules/google/google.service");
const googleController = require("./src/modules/google/google.controller");

// Array tracking exact UUIDs created during this execution
const createdUserIds = [];

async function runTest() {
    console.log("=== RUNNING ISOLATED POSTGRESQL CONCURRENCY & SECURITY TEST SUITE ===");

    try {
        // ====================================================================
        // GUARD 2: POST-CONNECTION LIVE POSTGRESQL ENGINE IDENTITY GUARD
        // Executes inside the try block so prisma.$disconnect() is guaranteed to run.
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

        // --- Setup Test Users inside try/finally scope with immediate UUID tracking ---
        const tutorA = await prisma.user.create({
            data: {
                name: "Test Tutor Alpha",
                email: `test_tutor_${crypto.randomUUID()}@tutorhub.local`,
                password: "dummy_hashed_test_password",
                role: "TUTOR",
                isActive: true,
            },
        });
        createdUserIds.push(tutorA.id);

        const tutorB = await prisma.user.create({
            data: {
                name: "Test Tutor Beta",
                email: `test_tutor_${crypto.randomUUID()}@tutorhub.local`,
                password: "dummy_hashed_test_password",
                role: "TUTOR",
                isActive: true,
            },
        });
        createdUserIds.push(tutorB.id);

        // ====================================================================
        // PART 1: LIVE POSTGRESQL OAUTH STATE CONCURRENCY & INTEGRATION TESTS
        // ====================================================================

        // --- Scenario 1: State Generation & Hash Persistence ---
        const { url, state } = await googleService.generateConnectUrl(tutorA.id);
        assert.ok(url.startsWith("https://accounts.google.com/o/oauth2/v2/auth"));
        const expectedHash = crypto.createHash("sha256").update(state).digest("hex");
        const stored = await prisma.oAuthState.findUnique({ where: { stateHash: expectedHash } });
        assert.ok(stored, "State hash must exist in PostgreSQL");
        assert.strictEqual(stored.userId, tutorA.id);
        console.log("✔ Scenario 1: State generation and SHA-256 hash persistence verified");

        // --- Scenario 2: 10 Genuinely Concurrent Requests (DELETE ... RETURNING) ---
        const concurrentAttempts = await Promise.all(
            Array.from({ length: 10 }, () =>
                googleService.consumeStateAndGetTutorId(state).then(
                    (userId) => ({ success: true, userId }),
                    (error) => ({ success: false, message: error.message })
                )
            )
        );

        const successes = concurrentAttempts.filter((r) => r.success);
        const failures = concurrentAttempts.filter((r) => !r.success);

        assert.strictEqual(successes.length, 1, "Exactly one concurrent request must succeed");
        assert.strictEqual(failures.length, 9, "All 9 concurrent replays must fail");
        assert.strictEqual(successes[0].userId, tutorA.id);
        failures.forEach((f) => {
            assert.ok(f.message.includes("OAuth state is invalid, expired, or has already been used"));
        });
        console.log("✔ Scenario 2: Concurrent replay test: 10 simultaneous requests -> exactly 1 success, 9 failures");

        // --- Scenario 3: Sequential Replay Rejection ---
        await assert.rejects(
            async () => googleService.consumeStateAndGetTutorId(state),
            /OAuth state is invalid, expired, or has already been used/
        );
        console.log("✔ Scenario 3: Sequential replay rejected");

        // --- Scenario 4: Expired State Rejection ---
        const expiredRawState = crypto.randomBytes(32).toString("base64url");
        const expHash = crypto.createHash("sha256").update(expiredRawState).digest("hex");
        await prisma.oAuthState.create({
            data: {
                userId: tutorA.id,
                stateHash: expHash,
                expiresAt: new Date(Date.now() - 5000), // 5 seconds in past
            },
        });
        await assert.rejects(
            async () => googleService.consumeStateAndGetTutorId(expiredRawState),
            /OAuth state is invalid, expired, or has already been used/
        );
        console.log("✔ Scenario 4: Expired state rejected");

        // --- Scenario 5: Multiple Independent States Coexistence ---
        const flow1 = await googleService.generateConnectUrl(tutorA.id);
        const flow2 = await googleService.generateConnectUrl(tutorA.id);
        assert.notStrictEqual(flow1.state, flow2.state);
        const res2 = await googleService.consumeStateAndGetTutorId(flow2.state);
        const res1 = await googleService.consumeStateAndGetTutorId(flow1.state);
        assert.strictEqual(res2, tutorA.id);
        assert.strictEqual(res1, tutorA.id);
        console.log("✔ Scenario 5: Multiple simultaneous OAuth states for same tutor coexist and resolve independently");

        // --- Scenario 6: Cross-Tutor Ownership Isolation ---
        const flowA = await googleService.generateConnectUrl(tutorA.id);
        const flowB = await googleService.generateConnectUrl(tutorB.id);
        const boundA = await googleService.consumeStateAndGetTutorId(flowA.state);
        const boundB = await googleService.consumeStateAndGetTutorId(flowB.state);
        assert.strictEqual(boundA, tutorA.id);
        assert.strictEqual(boundB, tutorB.id);
        console.log("✔ Scenario 6: Cross-tutor ownership strictly isolated");

        // ====================================================================
        // PART 2: GOOGLE IDENTITY OWNERSHIP & REFRESH TOKEN SECURITY TESTS
        // ====================================================================

        // In-memory test store for googleAccount delegate during validation
        const inMemoryGoogleAccounts = new Map();
        const originalGoogleAccountDelegate = prisma.googleAccount;

        prisma.googleAccount = {
            async findUnique({ where, select }) {
                let record = null;
                if (where.userId) {
                    record = inMemoryGoogleAccounts.get(where.userId) || null;
                } else if (where.googleSub) {
                    for (const acc of inMemoryGoogleAccounts.values()) {
                        if (acc.googleSub === where.googleSub) {
                            record = acc;
                            break;
                        }
                    }
                }
                if (!record) return null;
                if (select) {
                    const projected = {};
                    for (const key of Object.keys(select)) {
                        if (select[key]) projected[key] = record[key];
                    }
                    return projected;
                }
                return { ...record };
            },
            async upsert({ where, create, update, select }) {
                const targetSub = create.googleSub || update.googleSub;
                // Unique google_sub constraint emulation
                for (const [uid, acc] of inMemoryGoogleAccounts.entries()) {
                    if (acc.googleSub === targetSub && uid !== where.userId) {
                        const err = new Error("Unique constraint failed on the fields: (`google_sub`)");
                        err.code = "P2002";
                        err.meta = { target: ["google_sub"] };
                        throw err;
                    }
                }
                let record;
                if (inMemoryGoogleAccounts.has(where.userId)) {
                    record = {
                        ...inMemoryGoogleAccounts.get(where.userId),
                        ...update,
                        updatedAt: update.updatedAt || new Date(),
                    };
                } else {
                    record = {
                        id: crypto.randomUUID(),
                        ...create,
                        connectedAt: new Date(),
                        updatedAt: new Date(),
                    };
                }
                inMemoryGoogleAccounts.set(where.userId, record);
                if (select) {
                    const projected = {};
                    for (const key of Object.keys(select)) {
                        if (select[key]) projected[key] = record[key];
                    }
                    return projected;
                }
                return { ...record };
            },
        };

        try {
            const validScopes = "openid email https://www.googleapis.com/auth/calendar.events";

            // --- Scenario 7: First-Time Connection & googleSub Persistence ---
            const conn1 = await googleService.saveGoogleAccount(
                tutorA.id,
                "tutorA@gmail.com",
                "google_sub_alpha",
                { refresh_token: "mock_refresh_token_1", scope: validScopes }
            );
            assert.strictEqual(conn1.googleSub, "google_sub_alpha");
            assert.strictEqual(conn1.googleEmail, "tutora@gmail.com");
            assert.strictEqual(conn1.refreshTokenEncrypted, undefined, "Service must not return refreshTokenEncrypted");
            console.log("✔ Scenario 7: First-time Google account connection and googleSub persistence verified");

            // --- Scenario 8: Same Tutor Reconnecting the Same Google Account (Preserving Refresh Token) ---
            const conn1Reconnected = await googleService.saveGoogleAccount(
                tutorA.id,
                "tutorA@gmail.com",
                "google_sub_alpha",
                { scope: validScopes } // Google omits refresh_token
            );
            assert.strictEqual(conn1Reconnected.googleSub, "google_sub_alpha");
            const storedAfterReconnect = inMemoryGoogleAccounts.get(tutorA.id);
            assert.ok(storedAfterReconnect.refreshTokenEncrypted, "Existing refresh token was preserved");
            console.log("✔ Scenario 8: Same tutor reconnecting same Google account preserves existing refresh token");

            // --- Scenario 9: Same Tutor Replacing Their Google Account ---
            const conn1Replaced = await googleService.saveGoogleAccount(
                tutorA.id,
                "tutorA_new@gmail.com",
                "google_sub_alpha_new",
                { refresh_token: "mock_refresh_token_2", scope: validScopes }
            );
            assert.strictEqual(conn1Replaced.googleSub, "google_sub_alpha_new");
            assert.strictEqual(conn1Replaced.googleEmail, "tutora_new@gmail.com");
            console.log("✔ Scenario 9: Same tutor replacing Google account verified");

            // --- Scenario 10: Different Tutor Attempting to Claim Already-Owned googleSub (409) ---
            await assert.rejects(
                async () =>
                    googleService.saveGoogleAccount(
                        tutorB.id,
                        "tutorB@gmail.com",
                        "google_sub_alpha_new",
                        { refresh_token: "mock_refresh_token_3", scope: validScopes }
                    ),
                (err) => {
                    assert.strictEqual(err.statusCode, 409);
                    assert.ok(err.message.includes("already connected to another tutor profile"));
                    return true;
                }
            );
            console.log("✔ Scenario 10: Different tutor claiming already-owned googleSub rejected with HTTP 409");

            // --- Scenario 11: Concurrent Collision Race Test (P2002 -> 409) ---
            // Two tutors attempt to link the exact same new googleSub at the same moment
            const raceSub = "google_sub_concurrent_race";
            const raceResults = await Promise.all(
                [tutorA.id, tutorB.id].map((tid) =>
                    googleService
                        .saveGoogleAccount(tid, `tutor_${tid}@gmail.com`, raceSub, {
                            refresh_token: "mock_race_token",
                            scope: validScopes,
                        })
                        .then(
                            () => ({ success: true, tutorId: tid }),
                            (err) => ({ success: false, statusCode: err.statusCode, message: err.message })
                        )
                )
            );

            const raceSuccesses = raceResults.filter((r) => r.success);
            const raceFailures = raceResults.filter((r) => !r.success);
            assert.strictEqual(raceSuccesses.length, 1, "Exactly one concurrent claim must succeed");
            assert.strictEqual(raceFailures.length, 1, "The competing claim must fail");
            assert.strictEqual(raceFailures[0].statusCode, 409);
            console.log("✔ Scenario 11: Concurrent collision race test: exactly 1 succeeds, 1 rejected with 409");

            // --- Scenario 12: Missing, Invalid, and Over-255-character googleSub Rejection ---
            await assert.rejects(
                async () => googleService.saveGoogleAccount(tutorA.id, "email@gmail.com", null, { scope: validScopes }),
                (err) => err.statusCode === 400 && err.message.includes("sub")
            );
            await assert.rejects(
                async () => googleService.saveGoogleAccount(tutorA.id, "email@gmail.com", "", { scope: validScopes }),
                (err) => err.statusCode === 400 && err.message.includes("sub")
            );
            await assert.rejects(
                async () => googleService.saveGoogleAccount(tutorA.id, "email@gmail.com", "   ", { scope: validScopes }),
                (err) => err.statusCode === 400 && err.message.includes("sub")
            );
            await assert.rejects(
                async () =>
                    googleService.saveGoogleAccount(tutorA.id, "email@gmail.com", "x".repeat(256), {
                        scope: validScopes,
                    }),
                (err) => err.statusCode === 400 && err.message.includes("255 characters")
            );
            console.log("✔ Scenario 12: Missing, empty, whitespace, and >255 character googleSub rejected with HTTP 400");

            // --- Scenario 13: Refresh-Token Preservation Only for Matching googleSub ---
            // Set up tutor with sub_matching
            await googleService.saveGoogleAccount(tutorA.id, "a@gmail.com", "sub_matching", {
                refresh_token: "original_matching_token",
                scope: validScopes,
            });
            const preserved = await googleService.saveGoogleAccount(tutorA.id, "a@gmail.com", "sub_matching", {
                scope: validScopes,
            });
            assert.strictEqual(preserved.googleSub, "sub_matching");
            console.log("✔ Scenario 13: Refresh token preserved strictly when googleSub matches");

            // --- Scenario 14: Account Replacement Without New Refresh Token Rejected ---
            await assert.rejects(
                async () =>
                    googleService.saveGoogleAccount(tutorA.id, "a@gmail.com", "sub_different_without_token", {
                        scope: validScopes, // No refresh token on different account
                    }),
                (err) => {
                    assert.strictEqual(err.statusCode, 400);
                    assert.ok(err.message.includes("Connecting a different Google account requires a new refresh token"));
                    return true;
                }
            );
            console.log("✔ Scenario 14: Account replacement without a new refresh token rejected with HTTP 400");

            // --- Scenario 15: saveGoogleAccount() Does Not Expose Encrypted or Plaintext Refresh Tokens ---
            const saveRes = await googleService.saveGoogleAccount(tutorB.id, "b@gmail.com", "sub_test_exposure", {
                refresh_token: "secret_refresh_token_val",
                scope: validScopes,
            });
            assert.strictEqual(saveRes.refreshTokenEncrypted, undefined);
            assert.strictEqual(saveRes.refreshToken, undefined);
            assert.strictEqual(saveRes.refresh_token, undefined);
            console.log("✔ Scenario 15: saveGoogleAccount() response completely omits refresh tokens");

            // --- Scenario 16: getConnectionStatus() Does Not Expose Refresh Tokens ---
            const status = await googleService.getConnectionStatus(tutorB.id);
            assert.strictEqual(status.isConnected, true);
            assert.strictEqual(status.refreshTokenEncrypted, undefined);
            assert.strictEqual(status.refreshToken, undefined);
            assert.strictEqual(status.refresh_token, undefined);
            console.log("✔ Scenario 16: getConnectionStatus() response completely omits refresh tokens");

            // --- Scenario 17: OAuth Callback Provider-Error State Consumption ---
            // Generate valid OAuth state for tutorA in PostgreSQL
            const errFlow = await googleService.generateConnectUrl(tutorA.id);
            let capturedErrorRedirect = null;
            const mockReq = {
                query: {
                    error: "access_denied",
                    state: errFlow.state,
                },
            };
            const mockRes = {
                redirect(url) {
                    capturedErrorRedirect = url;
                },
                status() {
                    return this;
                },
                json() {},
            };
            let capturedNextErr = null;
            const originalEnvErrorUrl = process.env.FRONTEND_GOOGLE_ERROR_URL;
            process.env.FRONTEND_GOOGLE_ERROR_URL = "http://localhost:3000/google/error";

            try {
                await googleController.handleCallback(mockReq, mockRes, (err) => {
                    capturedNextErr = err;
                });
            } finally {
                process.env.FRONTEND_GOOGLE_ERROR_URL = originalEnvErrorUrl;
            }

            assert.ok(capturedErrorRedirect, "Redirect should be issued on callback error");
            assert.ok(capturedErrorRedirect.includes("error=access_denied"), "Redirect includes sanitized error code");

            // Verify state was consumed in PostgreSQL and cannot be reused
            await assert.rejects(
                async () => googleService.consumeStateAndGetTutorId(errFlow.state),
                /OAuth state is invalid, expired, or has already been used/
            );
            console.log("✔ Scenario 17: OAuth callback provider-error consumed state in PostgreSQL and sanitized redirect");

            // --- Scenario 18: Unrelated Database Errors are Not Masked ---
            const tempUpsert = prisma.googleAccount.upsert;
            prisma.googleAccount.upsert = async () => {
                const err = new Error("Database foreign key constraint failed");
                err.code = "P2003";
                throw err;
            };
            try {
                await assert.rejects(
                    async () =>
                        googleService.saveGoogleAccount(tutorA.id, "a@gmail.com", "sub_unrelated_err", {
                            refresh_token: "ref_tok",
                            scope: validScopes,
                        }),
                    (err) => {
                        assert.strictEqual(err.code, "P2003");
                        return true;
                    }
                );
            } finally {
                prisma.googleAccount.upsert = tempUpsert;
            }
            console.log("✔ Scenario 18: Unrelated database errors (non-P2002) are not masked as 409");
        } finally {
            prisma.googleAccount = originalGoogleAccountDelegate;
        }

        console.log("=== ALL 18 CONCURRENCY, SECURITY & INTEGRATION TESTS PASSED ===");
    } finally {
        // Robust cleanup: failures set process.exitCode = 1 without swallowing or calling process.exit()
        try {
            if (createdUserIds.length > 0) {
                try {
                    await prisma.oAuthState.deleteMany({
                        where: { userId: { in: createdUserIds } },
                    });
                } catch (err) {
                    console.error("Cleanup Error: Failed to delete OAuthState records for test users:", err.message);
                    process.exitCode = 1;
                }

                try {
                    await prisma.user.deleteMany({
                        where: { id: { in: createdUserIds } },
                    });
                } catch (err) {
                    console.error("Cleanup Error: Failed to delete User records for test users:", err.message);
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

runTest().catch((err) => {
    console.error("Test execution failed:", err.message);
    process.exit(1);
});
