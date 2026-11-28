/**
 * Task 4.12 Logout Error Propagation, Idempotency & Concurrency Test Suite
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

// Set required environment variables
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-32-bytes-long!";
process.env.TOKEN_ENCRYPTION_KEY = process.env.TOKEN_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
process.env.NODE_ENV = "test";

const prisma = require("./src/config/db");
const app = require("./src/app");
const { hashToken, generateRefreshToken } = require("./src/utils/token");

// Tracking arrays for clean teardown
const createdUserIds = [];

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
        body: body ? JSON.stringify(body) : undefined,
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

// Cleanup helper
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

    if (createdUserIds.length > 0) {
        await safeStep("Delete RefreshTokens", () =>
            prisma.refreshToken.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );
        await safeStep("Delete WalletTransactions", () =>
            prisma.walletTransaction.deleteMany({
                where: { wallet: { userId: { in: createdUserIds } } },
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
        console.warn("Teardown warnings/errors:", errors);
    } else {
        console.log("Teardown completed cleanly.");
    }
}

// Test runner helper
let passedCount = 0;
let failedCount = 0;

function recordPass(testName) {
    passedCount++;
    console.log(`  [PASS] ${testName}`);
}

function recordFail(testName, err) {
    failedCount++;
    console.error(`  [FAIL] ${testName}:`, err.message || err);
}

// Main test execution
async function runTests() {
    console.log("================================================================================");
    console.log("Task 4.12: Logout Error Propagation, Idempotency & Concurrency Test Suite");
    console.log("Target Database: tutorhub_test ONLY (localhost:5432)");
    console.log("================================================================================\n");

    try {
        await startHttpServer();

        // Register a test user for this suite
        const userEmail = `logout-test-${Date.now()}@example.com`;
        const userPassword = "Password123!";

        const regRes = await makeRequest("POST", "/api/auth/register", {
            name: "Logout Test User",
            email: userEmail,
            password: userPassword,
            role: "STUDENT",
        });

        assert.strictEqual(regRes.status, 201, "User registration must succeed with 201");
        const userId = regRes.data.data.user.id;
        createdUserIds.push(userId);
        console.log(`Created test user ${userId} (${userEmail})\n`);

        // ====================================================================
        // Test 1: Missing / empty / non-string token remains idempotent (HTTP 200)
        // ====================================================================
        try {
            // Null token
            const resNull = await makeRequest("POST", "/api/auth/logout", { refreshToken: null });
            assert.strictEqual(resNull.status, 200);
            assert.strictEqual(resNull.data.success, true);
            assert.strictEqual(resNull.data.message, "Logged out successfully");

            // Empty string
            const resEmpty = await makeRequest("POST", "/api/auth/logout", { refreshToken: "" });
            assert.strictEqual(resEmpty.status, 200);
            assert.strictEqual(resEmpty.data.success, true);

            // Whitespace string
            const resWhitespace = await makeRequest("POST", "/api/auth/logout", { refreshToken: "    " });
            assert.strictEqual(resWhitespace.status, 200);
            assert.strictEqual(resWhitespace.data.success, true);

            // Missing refreshToken field completely
            const resMissing = await makeRequest("POST", "/api/auth/logout", {});
            assert.strictEqual(resMissing.status, 200);
            assert.strictEqual(resMissing.data.success, true);

            // Non-string type (number)
            const resNumber = await makeRequest("POST", "/api/auth/logout", { refreshToken: 12345 });
            assert.strictEqual(resNumber.status, 200);
            assert.strictEqual(resNumber.data.success, true);

            recordPass("Test 1: Missing, empty, whitespace, and non-string tokens remain safe and idempotent (HTTP 200)");
        } catch (err) {
            recordFail("Test 1: Missing / empty / non-string token idempotency", err);
        }

        // ====================================================================
        // Test 2: Unknown token remains idempotent (HTTP 200, no existence leak)
        // ====================================================================
        try {
            // Validly formatted JWT that does not exist in DB
            const fakeUser = { id: crypto.randomUUID(), role: "STUDENT" };
            const unknownToken = generateRefreshToken(fakeUser).token;
            const resUnknown = await makeRequest("POST", "/api/auth/logout", { refreshToken: unknownToken });
            assert.strictEqual(resUnknown.status, 200);
            assert.strictEqual(resUnknown.data.success, true);
            assert.strictEqual(resUnknown.data.message, "Logged out successfully");

            // Completely malformed non-JWT string
            const resMalformed = await makeRequest("POST", "/api/auth/logout", { refreshToken: "not-a-valid-token" });
            assert.strictEqual(resMalformed.status, 200);
            assert.strictEqual(resMalformed.data.success, true);

            recordPass("Test 2: Unknown and malformed tokens return HTTP 200 without exposing token existence");
        } catch (err) {
            recordFail("Test 2: Unknown token idempotency", err);
        }

        // ====================================================================
        // Test 3: Already-revoked family remains idempotent (HTTP 200)
        // ====================================================================
        try {
            const loginRes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });
            const t1 = loginRes.data.data.refreshToken;

            // First logout: revokes family
            const logout1 = await makeRequest("POST", "/api/auth/logout", { refreshToken: t1 });
            assert.strictEqual(logout1.status, 200);
            assert.strictEqual(logout1.data.success, true);

            // Second logout on same token: must remain idempotent HTTP 200
            const logout2 = await makeRequest("POST", "/api/auth/logout", { refreshToken: t1 });
            assert.strictEqual(logout2.status, 200);
            assert.strictEqual(logout2.data.success, true);

            // Third logout: remains idempotent HTTP 200
            const logout3 = await makeRequest("POST", "/api/auth/logout", { refreshToken: t1 });
            assert.strictEqual(logout3.status, 200);
            assert.strictEqual(logout3.data.success, true);

            recordPass("Test 3: Repeated logout on already-revoked family remains safe and idempotent (HTTP 200)");
        } catch (err) {
            recordFail("Test 3: Already-revoked family idempotency", err);
        }

        // ====================================================================
        // Test 4: Successful logout revokes the entire family
        // ====================================================================
        try {
            const loginRes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });
            const t1 = loginRes.data.data.refreshToken;

            // Rotate t1 -> t2 -> t3
            const rot1Res = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 });
            assert.strictEqual(rot1Res.status, 200);
            const t2 = rot1Res.data.data.refreshToken;

            const rot2Res = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t2 });
            assert.strictEqual(rot2Res.status, 200);
            const t3 = rot2Res.data.data.refreshToken;

            const t3Record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(t3) } });
            assert.strictEqual(t3Record.isRevoked, false, "t3 must be active before logout");

            // Logout using old token t1
            const logoutRes = await makeRequest("POST", "/api/auth/logout", { refreshToken: t1 });
            assert.strictEqual(logoutRes.status, 200);

            // DB verification: all tokens in family are revoked
            const familyTokens = await prisma.refreshToken.findMany({ where: { family: t3Record.family } });
            assert.strictEqual(familyTokens.length, 3, "Family must have exactly 3 tokens");
            for (const token of familyTokens) {
                assert.strictEqual(token.isRevoked, true, `Token ${token.id} must be revoked`);
            }

            // Attempting to refresh t3 must fail with HTTP 403
            const refreshT3 = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t3 });
            assert.strictEqual(refreshT3.status, 403, "Refreshing t3 after logout must be rejected with 403");

            recordPass("Test 4: Successful logout revokes entire family and renders all successors unusable");
        } catch (err) {
            recordFail("Test 4: Successful family logout", err);
        }

        // ====================================================================
        // Test 5: Database/transaction failure propagates instead of returning success
        // ====================================================================
        const capturedLogs = [];
        const originalConsoleError = console.error;
        let testToken;
        let testTokenHash;

        try {
            // Create a valid active session for failure tests
            const loginRes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });
            testToken = loginRes.data.data.refreshToken;
            testTokenHash = hashToken(testToken);

            // Intercept console.error to capture application error logs
            console.error = (...args) => {
                capturedLogs.push(args);
            };

            const originalTransaction = prisma.$transaction;
            try {
                // Simulate database connection failure during transaction
                prisma.$transaction = async () => {
                    const dbError = new Error("Connection to database lost during transaction execution");
                    dbError.code = "P1001";
                    throw dbError;
                };

                const failRes = await makeRequest("POST", "/api/auth/logout", {
                    refreshToken: testToken,
                });

                // Must NOT return 200! Must return HTTP 500!
                assert.strictEqual(failRes.status, 500, "Database failure must return HTTP 500, not 200");
                assert.strictEqual(failRes.data.success, false, "Response success must be false");
                assert.strictEqual(failRes.data.message, "Internal server error", "Must return sanitized error message");

                // Restore transaction to verify DB state
                prisma.$transaction = originalTransaction;

                // Verify token was NOT marked revoked in DB (since transaction aborted)
                const recordInDb = await prisma.refreshToken.findUnique({
                    where: { tokenHash: testTokenHash },
                });
                assert.strictEqual(recordInDb.isRevoked, false, "Token must remain active in DB when transaction fails");
            } finally {
                prisma.$transaction = originalTransaction;
            }

            recordPass("Test 5: Database/transaction failure propagates to HTTP 500 instead of falsely returning success");
        } catch (err) {
            recordFail("Test 5: Database failure propagation", err);
        } finally {
            console.error = originalConsoleError;
        }

        // ====================================================================
        // Test 6: Advisory-lock/query failure propagates instead of returning success
        // ====================================================================
        try {
            console.error = (...args) => {
                capturedLogs.push(args);
            };

            const originalTransaction = prisma.$transaction;
            try {
                // Simulate advisory lock failure inside real transaction
                prisma.$transaction = async (fn) => {
                    return originalTransaction.call(prisma, async (tx) => {
                        const origExecRaw = tx.$executeRaw;
                        try {
                            tx.$executeRaw = async () => {
                                const lockError = new Error("Advisory lock acquisition timeout: lock busy");
                                lockError.code = "55P03";
                                throw lockError;
                            };
                            return await fn(tx);
                        } finally {
                            tx.$executeRaw = origExecRaw;
                        }
                    });
                };

                const lockFailRes = await makeRequest("POST", "/api/auth/logout", {
                    refreshToken: testToken,
                });

                assert.strictEqual(lockFailRes.status, 500, "Advisory lock failure must return HTTP 500");
                assert.strictEqual(lockFailRes.data.success, false);
                assert.strictEqual(lockFailRes.data.message, "Internal server error");

                // Restore and verify DB record is un-revoked
                prisma.$transaction = originalTransaction;
                const recordInDb = await prisma.refreshToken.findUnique({
                    where: { tokenHash: testTokenHash },
                });
                assert.strictEqual(recordInDb.isRevoked, false, "Token must remain active after advisory lock failure");
            } finally {
                prisma.$transaction = originalTransaction;
            }

            recordPass("Test 6: Advisory-lock query failure triggers transaction abort and propagates to HTTP 500");
        } catch (err) {
            recordFail("Test 6: Advisory-lock failure propagation", err);
        } finally {
            console.error = originalConsoleError;
        }

        // ====================================================================
        // Test 7: Controller forwards service errors to next(error) & Global Error Handler
        // ====================================================================
        try {
            const authService = require("./src/modules/auth/auth.service");
            const originalRevoke = authService.revokeRefreshToken;

            try {
                authService.revokeRefreshToken = async () => {
                    const customErr = new Error("Service infrastructure failure");
                    customErr.statusCode = 503;
                    throw customErr;
                };

                const customFailRes = await makeRequest("POST", "/api/auth/logout", {
                    refreshToken: "any-token",
                });

                assert.strictEqual(customFailRes.status, 503, "Controller must forward service error status to next(error)");
                assert.strictEqual(
                    customFailRes.data.message,
                    "Internal server error",
                    "Global error handler sanitizes 5xx errors to 'Internal server error'"
                );
            } finally {
                authService.revokeRefreshToken = originalRevoke;
            }

            recordPass("Test 7: Controller cleanly forwards service errors to next(error) for centralized handling");
        } catch (err) {
            recordFail("Test 7: Controller error forwarding", err);
        }

        // ====================================================================
        // Test 8: Global error handler responds with HTTP 500 and sanitized message
        // ====================================================================
        try {
            const authService = require("./src/modules/auth/auth.service");
            const originalRevoke = authService.revokeRefreshToken;

            try {
                authService.revokeRefreshToken = async () => {
                    throw new Error("Sensitive internal database exception details: table_users_corrupt");
                };

                const errRes = await makeRequest("POST", "/api/auth/logout", {
                    refreshToken: "any-token",
                });

                assert.strictEqual(errRes.status, 500, "Unexpected 500 error must return status 500");
                assert.strictEqual(
                    errRes.data.message,
                    "Internal server error",
                    "Global error handler must sanitize internal message to 'Internal server error'"
                );
                assert(!JSON.stringify(errRes.data).includes("table_users_corrupt"), "Must not expose internal details");
            } finally {
                authService.revokeRefreshToken = originalRevoke;
            }

            recordPass("Test 8: Global error handler sanitizes internal 500 errors without leaking internal details");
        } catch (err) {
            recordFail("Test 8: Global error handler sanitization", err);
        }

        // ====================================================================
        // Test 9: No raw token or token hash appears in application error logs
        // ====================================================================
        try {
            const serializedLogs = capturedLogs
                .flat()
                .map((arg) => (typeof arg === "object" ? JSON.stringify(arg) : String(arg)))
                .join(" ");

            assert(
                !serializedLogs.includes(testToken),
                "Application error logs must NEVER expose the raw refresh token"
            );
            assert(
                !serializedLogs.includes(testTokenHash),
                "Application error logs must NOT expose the token hash"
            );

            recordPass("Test 9: Verification confirmed zero raw tokens or token hashes in application error logs");
        } catch (err) {
            recordFail("Test 9: Credential leakage in logs", err);
        }

        // ====================================================================
        // Test 10: Cross-family session isolation
        // ====================================================================
        try {
            const sessARes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });
            const sessBRes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });

            const tokenA = sessARes.data.data.refreshToken;
            const tokenB = sessBRes.data.data.refreshToken;

            const recordA = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(tokenA) } });
            const recordB = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(tokenB) } });

            assert.notStrictEqual(recordA.family, recordB.family, "Distinct sessions must have distinct family UUIDs");

            // Logout session A
            const logoutARes = await makeRequest("POST", "/api/auth/logout", { refreshToken: tokenA });
            assert.strictEqual(logoutARes.status, 200);

            // Family A tokens must be revoked
            const familyATokens = await prisma.refreshToken.findMany({ where: { family: recordA.family } });
            for (const t of familyATokens) {
                assert.strictEqual(t.isRevoked, true, "Session A tokens must be revoked");
            }

            // Family B tokens must REMAIN active
            const recordBAfter = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(tokenB) } });
            assert.strictEqual(recordBAfter.isRevoked, false, "Session B token must remain active");

            // Session A refresh fails with 403
            const refARes = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: tokenA });
            assert.strictEqual(refARes.status, 403, "Session A must be blocked");

            // Session B refresh SUCCEEDS with 200
            const refBRes = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: tokenB });
            assert.strictEqual(refBRes.status, 200, "Session B must remain completely functional");

            recordPass("Test 10: Cross-family session isolation: logging out Session A leaves Session B fully operational");
        } catch (err) {
            recordFail("Test 10: Cross-family session isolation", err);
        }

        // ====================================================================
        // Test 11: Concurrent logout and refresh (race condition)
        // ====================================================================
        try {
            const loginRes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });
            const t1 = loginRes.data.data.refreshToken;
            const t1Record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(t1) } });

            // Launch refresh and logout concurrently
            const [refreshRes, logoutRes] = await Promise.all([
                makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 }),
                makeRequest("POST", "/api/auth/logout", { refreshToken: t1 }),
            ]);

            assert.strictEqual(logoutRes.status, 200, "Logout must succeed with 200");
            assert([200, 403].includes(refreshRes.status), `Refresh must return 200 or 403, got ${refreshRes.status}`);

            // DB verification: regardless of execution order, ZERO active tokens remain in family!
            const familyTokens = await prisma.refreshToken.findMany({ where: { family: t1Record.family } });
            assert(familyTokens.length >= 1, "Family tokens must exist");
            const activeTokens = familyTokens.filter((t) => !t.isRevoked);
            assert.strictEqual(activeTokens.length, 0, "Zero active tokens must remain in family after concurrent logout");

            recordPass("Test 11: Concurrent logout and refresh: zero active tokens remain in family regardless of race winner");
        } catch (err) {
            recordFail("Test 11: Concurrent logout and refresh", err);
        }

        // ====================================================================
        // Test 12: Concurrent logout and replay recovery without deadlocks
        // ====================================================================
        try {
            // Setup a consumed token chain: t1 -> t2 -> t3
            const loginRes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });
            const t1 = loginRes.data.data.refreshToken;

            const rot1Res = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 });
            const t2 = rot1Res.data.data.refreshToken;

            const rot2Res = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t2 });
            const t3 = rot2Res.data.data.refreshToken;

            const t3Record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(t3) } });

            // Fire 5 replay requests on t1 AND 5 logout requests on t3 simultaneously!
            const promises = [
                makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 }),
                makeRequest("POST", "/api/auth/logout", { refreshToken: t3 }),
                makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 }),
                makeRequest("POST", "/api/auth/logout", { refreshToken: t3 }),
                makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 }),
                makeRequest("POST", "/api/auth/logout", { refreshToken: t3 }),
                makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 }),
                makeRequest("POST", "/api/auth/logout", { refreshToken: t3 }),
                makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 }),
                makeRequest("POST", "/api/auth/logout", { refreshToken: t3 }),
            ];

            const results = await Promise.all(promises);

            // Verify none crashed with 500 or deadlock
            for (let i = 0; i < results.length; i++) {
                const res = results[i];
                assert.notStrictEqual(res.status, 500, `Request ${i} must not fail with HTTP 500`);
                assert([200, 403].includes(res.status), `Request ${i} must be 200 or 403, got ${res.status}`);
            }

            // DB verification: all tokens in family are revoked, 0 active tokens
            const familyTokens = await prisma.refreshToken.findMany({ where: { family: t3Record.family } });
            const activeTokens = familyTokens.filter((t) => !t.isRevoked);
            assert.strictEqual(activeTokens.length, 0, "Zero active tokens remain after concurrent replay and logout");

            recordPass("Test 12: Concurrent logout and replay recovery: 10 parallel requests complete with zero deadlocks");
        } catch (err) {
            recordFail("Test 12: Concurrent logout and replay recovery", err);
        }

        // ====================================================================
        // Test 13: 15-second grace window preservation for normal retries
        // ====================================================================
        try {
            const loginRes = await makeRequest("POST", "/api/auth/login", {
                email: userEmail,
                password: userPassword,
            });
            const t1 = loginRes.data.data.refreshToken;

            // Normal rotation t1 -> t2
            const rotRes = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 });
            assert.strictEqual(rotRes.status, 200);
            const t2 = rotRes.data.data.refreshToken;

            // In-flight network retry of t1 (without having logged out) within grace window
            const retryRes = await makeRequest("POST", "/api/auth/refresh-token", { refreshToken: t1 });
            assert.strictEqual(retryRes.status, 200, "In-flight retry within grace window must succeed");
            assert.strictEqual(retryRes.data.data.refreshToken, t2, "Retry must return the same successor token");

            recordPass("Test 13: 15-second grace window preservation: legitimate in-flight retry recovers successor without revoking session");
        } catch (err) {
            recordFail("Test 13: 15-second grace window preservation", err);
        }

    } finally {
        await stopHttpServer();
        await cleanupAllTestRecords();
    }

    console.log("\n================================================================================");
    console.log(`Test Results: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log("================================================================================");

    if (failedCount > 0) {
        process.exit(1);
    }
}

runTests().catch((err) => {
    console.error("FATAL SUITE ERROR:", err);
    process.exit(1);
});
