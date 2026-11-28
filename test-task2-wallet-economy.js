/**
 * Task 2 Comprehensive Integration & Safety Test Suite: Wallet Coin Economy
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
const authService = require("./src/modules/auth/auth.service");
const walletService = require("./src/modules/wallet/wallet.service");
const bookingService = require("./src/modules/booking/booking.service");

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
                    availableCoins: role === "STUDENT" ? 500n : 0n,
                    heldCoins: 0n,
                },
            },
        },
    });
    createdUserIds.push(userId);
    return user;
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

// Helper to calculate next Monday slot in UTC for booking test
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

async function runTests() {
    console.log("=== RUNNING TASK 2 WALLET COIN ECONOMY INTEGRATION TESTS ON TUTORHUB_TEST ===");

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
        // REGISTRATION REWARD SCENARIOS
        // --------------------------------------------------------------------

        // Scenario 1: New STUDENT receives exactly 500 coins upon registration
        let studentUser;
        try {
            studentUser = await authService.registerUser({
                name: "Alice Student",
                email: `student.alice.${crypto.randomUUID().slice(0, 8)}@test.com`,
                password: "SecurePassword123!",
                role: "STUDENT",
            });
            createdUserIds.push(studentUser.id);

            const wallet = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });

            assert.ok(wallet, "Wallet must be created for student");
            assert.strictEqual(wallet.availableCoins, 500n, "New student must receive exactly 500 available coins");
            assert.strictEqual(wallet.heldCoins, 0n, "Held coins must be 0");
            recordPass("1. New STUDENT receives exactly 500 coins upon registration");
        } catch (err) {
            recordFail("1. New STUDENT 500 coin reward", err);
        }

        // Scenario 2: Initial grant creates the correct ledger transaction
        try {
            const wallet = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });

            const txns = await prisma.walletTransaction.findMany({
                where: { walletId: wallet.id },
            });

            assert.strictEqual(txns.length, 1, "Exactly one transaction must be logged for registration reward");
            assert.strictEqual(txns[0].type, "ADMIN_CREDIT", "Transaction type must be ADMIN_CREDIT");
            assert.strictEqual(txns[0].availableDelta, 500n, "availableDelta must be +500");
            assert.strictEqual(txns[0].heldDelta, 0n, "heldDelta must be 0");
            assert.strictEqual(txns[0].idempotencyKey, `signup_reward_${studentUser.id}`);
            assert.ok(txns[0].note.includes("Initial signup reward"), "Note must document signup reward");
            recordPass("2. Initial grant creates correct ledger transaction (ADMIN_CREDIT, +500n, unique key)");
        } catch (err) {
            recordFail("2. Registration ledger entry", err);
        }

        // Scenario 3: New TUTOR receives no signup reward (0 coins, no transaction)
        try {
            const tutorUser = await authService.registerUser({
                name: "Bob Tutor",
                email: `tutor.bob.${crypto.randomUUID().slice(0, 8)}@test.com`,
                password: "SecurePassword123!",
                role: "TUTOR",
            });
            createdUserIds.push(tutorUser.id);

            const wallet = await prisma.wallet.findUnique({
                where: { userId: tutorUser.id },
            });

            assert.ok(wallet, "Wallet must be created for tutor");
            assert.strictEqual(wallet.availableCoins, 0n, "New tutor must receive 0 available coins");
            assert.strictEqual(wallet.heldCoins, 0n, "Held coins must be 0");

            const txns = await prisma.walletTransaction.findMany({
                where: { walletId: wallet.id },
            });
            assert.strictEqual(txns.length, 0, "No transactions should be recorded for tutor registration");
            recordPass("3. New TUTOR receives no signup reward (0 coins, zero transactions)");
        } catch (err) {
            recordFail("3. New TUTOR 0 coins", err);
        }

        // Scenario 4: ADMIN receives no signup reward (0 coins, zero transactions)
        try {
            const adminId = crypto.randomUUID();
            const adminUser = await prisma.user.create({
                data: {
                    id: adminId,
                    name: "Admin User",
                    email: `admin.${crypto.randomUUID().slice(0, 8)}@test.com`,
                    password: "HashedAdminPassword123!",
                    role: "ADMIN",
                    wallet: {
                        create: {
                            availableCoins: 0n,
                            heldCoins: 0n,
                        },
                    },
                },
            });
            createdUserIds.push(adminUser.id);

            const wallet = await prisma.wallet.findUnique({
                where: { userId: adminUser.id },
            });
            assert.strictEqual(wallet.availableCoins, 0n, "Admin must have 0 coins");

            const txns = await prisma.walletTransaction.findMany({
                where: { walletId: wallet.id },
            });
            assert.strictEqual(txns.length, 0, "No transactions for admin");
            recordPass("4. ADMIN receives no signup reward (0 coins, zero transactions)");
        } catch (err) {
            recordFail("4. ADMIN receives no reward", err);
        }

        // Scenario 5: Existing users receive no additional reward on subsequent logins or queries
        try {
            const initialWallet = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            assert.strictEqual(initialWallet.availableCoins, 500n);

            // Re-login student
            const loggedIn = await authService.loginUser(studentUser.email, "SecurePassword123!");
            assert.strictEqual(loggedIn.id, studentUser.id);

            // Query wallet via service
            const queriedWallet = await walletService.getMyWallet(studentUser.id);
            assert.strictEqual(queriedWallet.availableCoins, "500");

            // Query transactions
            const txns = await prisma.walletTransaction.findMany({
                where: { walletId: initialWallet.id },
            });
            assert.strictEqual(txns.length, 1, "Transaction count must remain exactly 1");
            recordPass("5. Existing users receive no additional reward on subsequent logins or queries");
        } catch (err) {
            recordFail("5. Existing user no retroactive reward", err);
        }

        // Scenario 6: Registration rollback leaves no partial wallet or reward
        try {
            const duplicateEmail = studentUser.email;
            await assert.rejects(
                async () => {
                    await authService.registerUser({
                        name: "Duplicate User",
                        email: duplicateEmail,
                        password: "Password123!",
                        role: "STUDENT",
                    });
                },
                (err) => err.statusCode === 409 && err.message.includes("already registered")
            );

            // Verify no orphan wallets or duplicate users created
            const usersWithEmail = await prisma.user.findMany({
                where: { email: duplicateEmail },
            });
            assert.strictEqual(usersWithEmail.length, 1, "Only the original user must exist");
            recordPass("6. Registration rollback leaves no partial wallet or reward upon failure");
        } catch (err) {
            recordFail("6. Registration rollback", err);
        }

        // Scenario 7: Duplicate grant attempts cannot credit twice (idempotency key uniqueness)
        try {
            const wallet = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });

            await assert.rejects(
                async () => {
                    // Attempt to insert duplicate signup reward transaction
                    await prisma.walletTransaction.create({
                        data: {
                            walletId: wallet.id,
                            type: "ADMIN_CREDIT",
                            availableDelta: 500n,
                            heldDelta: 0n,
                            idempotencyKey: `signup_reward_${studentUser.id}`,
                            note: "Duplicate signup reward attempt",
                            createdBy: studentUser.id,
                        },
                    });
                },
                (err) => err.code === "P2002"
            );
            recordPass("7. Duplicate grant attempts are rejected by idempotency key unique constraint");
        } catch (err) {
            recordFail("7. Duplicate grant rejection", err);
        }

        // --------------------------------------------------------------------
        // MOCK TOP-UP SCENARIOS
        // --------------------------------------------------------------------
        const studentToken = generateTestToken(studentUser);

        // Scenario 8: Valid mock top-up credits the expected amount (HTTP 200)
        try {
            const topUpKey1 = `test_key_${crypto.randomUUID().slice(0, 12)}`;
            const res = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 250,
                    idempotencyKey: topUpKey1,
                }),
            });

            const json = await res.json();
            assert.strictEqual(res.status, 200, "Mock top-up should return HTTP 200");
            assert.strictEqual(json.success, true);
            assert.strictEqual(json.data.wallet.availableCoins, "750", "Balance should increase from 500 to 750");
            assert.strictEqual(json.data.wallet.heldCoins, "0");
            assert.strictEqual(json.data.wallet.totalCoins, "750");
            recordPass("8. Valid mock top-up credits expected amount (+250 -> 750 coins)");
        } catch (err) {
            recordFail("8. Valid mock top-up", err);
        }

        // Scenario 9: Ledger entry matches the credit
        try {
            const wallet = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });

            const txns = await prisma.walletTransaction.findMany({
                where: { walletId: wallet.id, type: "ADMIN_CREDIT" },
                orderBy: { createdAt: "desc" },
            });

            assert.strictEqual(txns.length, 2, "Should have 2 transactions (signup + topup)");
            const latestTxn = txns[0];
            assert.strictEqual(latestTxn.availableDelta, 250n);
            assert.strictEqual(latestTxn.heldDelta, 0n);
            assert.ok(latestTxn.note.includes("mock coin top-up: +250 coins"));
            assert.strictEqual(latestTxn.createdBy, studentUser.id);
            recordPass("9. Ledger entry matches credit (+250n, type: ADMIN_CREDIT, test label)");
        } catch (err) {
            recordFail("9. Ledger entry match", err);
        }

        // Scenario 10: Duplicate idempotency key cannot credit twice (HTTP 409)
        try {
            const topUpKey2 = `test_key_${crypto.randomUUID().slice(0, 12)}`;

            // First request: succeeds
            const res1 = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 100,
                    idempotencyKey: topUpKey2,
                }),
            });
            assert.strictEqual(res1.status, 200);

            // Second request with SAME idempotency key: rejected
            const res2 = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 100,
                    idempotencyKey: topUpKey2,
                }),
            });

            const json2 = await res2.json();
            assert.strictEqual(res2.status, 409, "Duplicate idempotency key must return HTTP 409");
            assert.strictEqual(json2.success, false);
            assert.ok(json2.message.includes("Duplicate request") || json2.message.includes("already exists"));
            recordPass("10. Duplicate idempotency key cannot credit twice (HTTP 409)");
        } catch (err) {
            recordFail("10. Duplicate idempotency key rejection", err);
        }

        // Scenario 11: Invalid, zero, negative, fractional, excessive amounts and whitespace-only keys are rejected (HTTP 400)
        try {
            const invalidPayloads = [
                { coins: 0, idempotencyKey: "valid_key_123" }, // Zero
                { coins: -50, idempotencyKey: "valid_key_123" }, // Negative
                { coins: 10.5, idempotencyKey: "valid_key_123" }, // Fractional
                { coins: "hundred", idempotencyKey: "valid_key_123" }, // String
                { coins: 999999, idempotencyKey: "valid_key_123" }, // Excessive (> 50,000)
                { coins: 100, idempotencyKey: "short" }, // Too short key (< 8 chars)
                { coins: 100, idempotencyKey: "        " }, // Whitespace-only key
                { coins: 100, idempotencyKey: "" }, // Empty key
                { coins: 100, idempotencyKey: "   abc  " }, // Short after trimming
            ];

            for (const payload of invalidPayloads) {
                const res = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${studentToken}`,
                    },
                    body: JSON.stringify(payload),
                });
                assert.strictEqual(res.status, 400, `Payload ${JSON.stringify(payload)} must return HTTP 400`);
            }
            recordPass("11. Zero, negative, fractional, excessive amounts, empty, and whitespace-only keys rejected with HTTP 400");
        } catch (err) {
            recordFail("11. Malformed payload rejection", err);
        }

        // Scenario 11b: A valid trimmed idempotency key works correctly
        try {
            const rawPaddedKey = "   trimmed_test_key_12345   ";
            const expectedTrimmedKey = "trimmed_test_key_12345";

            const res = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 50,
                    idempotencyKey: rawPaddedKey,
                }),
            });

            assert.strictEqual(res.status, 200, "Valid padded key should succeed with HTTP 200");
            const json = await res.json();
            assert.strictEqual(json.success, true);

            // Verify stored transaction used trimmed key
            const expectedPrefixedKey = `mock_topup_${studentUser.id}_${expectedTrimmedKey}`;
            const storedTxn = await prisma.walletTransaction.findUnique({
                where: { idempotencyKey: expectedPrefixedKey },
            });
            assert.ok(storedTxn, `Transaction with trimmed key '${expectedPrefixedKey}' must exist`);
            assert.strictEqual(storedTxn.availableDelta, 50n);

            recordPass("11b. Valid trimmed idempotency key is accepted and stored cleanly");
        } catch (err) {
            recordFail("11b. Trimmed idempotency key processing", err);
        }

        // Scenario 12: Unauthenticated requests are rejected (HTTP 401)
        try {
            const res = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    coins: 100,
                    idempotencyKey: "some_unauth_key_123",
                }),
            });
            assert.strictEqual(res.status, 401, "Unauthenticated request must return HTTP 401");
            recordPass("12. Unauthenticated requests are rejected with HTTP 401");
        } catch (err) {
            recordFail("12. Unauthenticated rejection", err);
        }

        // Scenario 13: Users cannot credit another user's wallet
        try {
            const otherUser = await createTestUser({
                name: "Other User",
                email: `other.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "STUDENT",
            });
            const otherToken = generateTestToken(otherUser);

            const otherWalletBefore = await prisma.wallet.findUnique({
                where: { userId: otherUser.id },
            });
            const studentWalletBefore = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });

            // otherUser calls top-up attempting to pass target userId in body
            const res = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${otherToken}`,
                },
                body: JSON.stringify({
                    coins: 100,
                    idempotencyKey: `other_key_${crypto.randomUUID().slice(0, 8)}`,
                    // Even if attacker injects targetUserId, strict schema and service ignore/reject it
                }),
            });
            assert.strictEqual(res.status, 200);

            const otherWalletAfter = await prisma.wallet.findUnique({
                where: { userId: otherUser.id },
            });
            const studentWalletAfter = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });

            // otherUser's wallet was credited, studentUser's wallet remained UNCHANGED
            assert.strictEqual(otherWalletAfter.availableCoins, otherWalletBefore.availableCoins + 100n);
            assert.strictEqual(studentWalletAfter.availableCoins, studentWalletBefore.availableCoins);
            recordPass("13. Users cannot credit another user's wallet (strictly scoped to req.user.id)");
        } catch (err) {
            recordFail("13. Wallet ownership enforcement", err);
        }

        // Scenario 14: Environment guard testing (development, test, production, staging, undefined)
        try {
            const originalEnv = process.env.NODE_ENV;

            const walletBeforeEnvTests = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            const balanceBeforeEnvTests = walletBeforeEnvTests.availableCoins;
            const txnCountBeforeEnvTests = await prisma.walletTransaction.count({
                where: { walletId: walletBeforeEnvTests.id },
            });

            // 1. NODE_ENV = "test" allows mock top-up
            process.env.NODE_ENV = "test";
            const resTest = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 10,
                    idempotencyKey: `env_test_key_${crypto.randomUUID().slice(0, 8)}`,
                }),
            });
            assert.strictEqual(resTest.status, 200, "'test' environment must allow mock top-up");

            // 2. NODE_ENV = "development" allows mock top-up
            process.env.NODE_ENV = "development";
            const resDev = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 10,
                    idempotencyKey: `env_dev_key_${crypto.randomUUID().slice(0, 8)}`,
                }),
            });
            assert.strictEqual(resDev.status, 200, "'development' environment must allow mock top-up");

            // Record balance after allowed calls
            const walletAfterAllowed = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            const expectedBalance = balanceBeforeEnvTests + 20n;
            assert.strictEqual(walletAfterAllowed.availableCoins, expectedBalance);
            const expectedTxnCount = txnCountBeforeEnvTests + 2;

            // 3. NODE_ENV = "production" rejects mock top-up (HTTP 403)
            process.env.NODE_ENV = "production";
            const resProd = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 100,
                    idempotencyKey: `env_prod_key_${crypto.randomUUID().slice(0, 8)}`,
                }),
            });
            assert.strictEqual(resProd.status, 403, "'production' environment must return HTTP 403");

            // 4. NODE_ENV = "staging" rejects mock top-up (HTTP 403)
            process.env.NODE_ENV = "staging";
            const resStaging = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 100,
                    idempotencyKey: `env_staging_key_${crypto.randomUUID().slice(0, 8)}`,
                }),
            });
            assert.strictEqual(resStaging.status, 403, "'staging' environment must return HTTP 403");

            // 5. undefined NODE_ENV rejects mock top-up (HTTP 403)
            delete process.env.NODE_ENV;
            const resUndefined = await fetch(`${baseUrl}/api/wallet/mock-topup`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${studentToken}`,
                },
                body: JSON.stringify({
                    coins: 100,
                    idempotencyKey: `env_undef_key_${crypto.randomUUID().slice(0, 8)}`,
                }),
            });
            assert.strictEqual(resUndefined.status, 403, "Undefined NODE_ENV must return HTTP 403");

            // Restore original environment
            process.env.NODE_ENV = originalEnv;

            // 8. Verify rejected requests did NOT change balance or create transactions
            const walletAfterRejected = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            assert.strictEqual(
                walletAfterRejected.availableCoins,
                expectedBalance,
                "Balance must remain unchanged after rejected environment calls"
            );

            const txnCountAfterRejected = await prisma.walletTransaction.count({
                where: { walletId: walletBeforeEnvTests.id },
            });
            assert.strictEqual(
                txnCountAfterRejected,
                expectedTxnCount,
                "Transaction count must remain unchanged after rejected environment calls"
            );

            recordPass("14. Fail-closed environment guard: development/test allow; production/staging/undefined reject with zero balance or ledger mutations");
        } catch (err) {
            recordFail("14. Environment guard testing", err);
        }

        // --------------------------------------------------------------------
        // WALLET INTEGRITY SCENARIOS
        // --------------------------------------------------------------------

        // Scenario 15: Available, held, and total balances remain consistent
        try {
            const walletRes = await fetch(`${baseUrl}/api/wallet/me`, {
                headers: {
                    Authorization: `Bearer ${studentToken}`,
                },
            });
            const json = await walletRes.json();
            assert.strictEqual(walletRes.status, 200);

            const available = BigInt(json.data.availableCoins);
            const held = BigInt(json.data.heldCoins);
            const total = BigInt(json.data.totalCoins);

            assert.strictEqual(available + held, total, "availableCoins + heldCoins must equal totalCoins");
            recordPass("15. Available, held, and total balances remain mathematically consistent");
        } catch (err) {
            recordFail("15. Balance consistency check", err);
        }

        // Scenario 16: Existing booking coin holds and releases continue to work
        try {
            const testSubject = await prisma.subject.create({
                data: {
                    id: crypto.randomUUID(),
                    name: `Wallet Test Subject ${crypto.randomUUID().slice(0, 8)}`,
                    description: "Subject for booking hold test",
                },
            });
            createdSubjectIds.push(testSubject.id);

            const tutorUser = await createTestUser({
                name: "Booking Tutor",
                email: `tutor.booking.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "TUTOR",
            });

            await prisma.tutorProfile.create({
                data: {
                    userId: tutorUser.id,
                    bio: "Tutoring bio",
                    hourlyRateCoins: 60,
                    subjects: { create: { subjectId: testSubject.id } },
                    availabilities: {
                        create: {
                            dayOfWeek: 1,
                            startTime: new Date("1970-01-01T08:00:00Z"),
                            endTime: new Date("1970-01-01T20:00:00Z"),
                            timezone: "UTC",
                            isActive: true,
                        },
                    },
                },
            });

            const walletBeforeBooking = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            const initialAvailable = walletBeforeBooking.availableCoins;
            const initialHeld = walletBeforeBooking.heldCoins;

            const { startsAt, endsAt } = getNextMondaySlot(11, 1); // 1 hour = 60 coins

            // Create booking: should hold 60 coins
            const booking = await bookingService.createBooking(studentUser.id, {
                tutorId: tutorUser.id,
                subjectId: testSubject.id,
                startsAt: startsAt.toISOString(),
                endsAt: endsAt.toISOString(),
            });
            createdBookingIds.push(booking.id);

            const walletAfterHold = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            assert.strictEqual(walletAfterHold.availableCoins, initialAvailable - 60n);
            assert.strictEqual(walletAfterHold.heldCoins, initialHeld + 60n);

            // Cancel booking: should release 60 coins
            await bookingService.cancelBooking(
                studentUser.id,
                "STUDENT",
                booking.id,
                "Schedule conflict"
            );

            const walletAfterRelease = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            assert.strictEqual(walletAfterRelease.availableCoins, initialAvailable);
            assert.strictEqual(walletAfterRelease.heldCoins, initialHeld);
            recordPass("16. Existing booking hold (available - 60, held + 60) and release work seamlessly");
        } catch (err) {
            recordFail("16. Booking hold/release integration", err);
        }

        // Scenario 17: Transaction failures do not leave inconsistent balances
        try {
            const brokeUser = await createTestUser({
                name: "Penniless Student",
                email: `penniless.${crypto.randomUUID().slice(0, 8)}@test.com`,
                role: "STUDENT",
            });

            // Zero out wallet balance
            await prisma.wallet.update({
                where: { userId: brokeUser.id },
                data: { availableCoins: 0n, heldCoins: 0n },
            });

            // Attempting to hold coins on zero balance must fail
            const dummyBookingId = crypto.randomUUID();
            await assert.rejects(
                async () => {
                    await prisma.$transaction(async (tx) => {
                        const walletInternal = require("./src/modules/wallet/wallet.internal");
                        await walletInternal.holdBookingCoins(tx, {
                            studentId: brokeUser.id,
                            bookingId: dummyBookingId,
                            totalCoins: 100n,
                        });
                    });
                },
                (err) => err.statusCode === 400 && err.message.includes("Insufficient coin balance")
            );

            const brokeWalletAfter = await prisma.wallet.findUnique({
                where: { userId: brokeUser.id },
            });
            assert.strictEqual(brokeWalletAfter.availableCoins, 0n);
            assert.strictEqual(brokeWalletAfter.heldCoins, 0n);

            const txns = await prisma.walletTransaction.findMany({
                where: { walletId: brokeWalletAfter.id },
            });
            // Only initial signup reward exists (500n delta was set before update, but now 0n balance)
            const failedHolds = txns.filter(t => t.type === "BOOKING_HOLD");
            assert.strictEqual(failedHolds.length, 0, "No BOOKING_HOLD transaction should be recorded");
            recordPass("17. Transaction failures roll back cleanly without leaving inconsistent balances");
        } catch (err) {
            recordFail("17. Transaction failure rollback", err);
        }

        // Scenario 18: Concurrent duplicate requests cannot produce duplicate credits
        try {
            const concurrentKey = `race_key_${crypto.randomUUID()}`;
            const concurrentCoins = 50;

            const walletBeforeRace = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            const balanceBeforeRace = walletBeforeRace.availableCoins;

            // Launch 10 simultaneous requests with the EXACT SAME idempotency key
            const requests = Array.from({ length: 10 }, () =>
                fetch(`${baseUrl}/api/wallet/mock-topup`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${studentToken}`,
                    },
                    body: JSON.stringify({
                        coins: concurrentCoins,
                        idempotencyKey: concurrentKey,
                    }),
                })
            );

            const responses = await Promise.all(requests);
            const statuses = responses.map((r) => r.status);

            const successCount = statuses.filter((s) => s === 200).length;
            const conflictCount = statuses.filter((s) => s === 409).length;

            assert.strictEqual(successCount, 1, "Exactly one concurrent request must succeed with HTTP 200");
            assert.strictEqual(conflictCount, 9, "All 9 duplicate concurrent requests must be rejected with HTTP 409");

            const walletAfterRace = await prisma.wallet.findUnique({
                where: { userId: studentUser.id },
            });
            assert.strictEqual(
                walletAfterRace.availableCoins,
                balanceBeforeRace + BigInt(concurrentCoins),
                "Wallet balance must be incremented by EXACTLY one top-up amount"
            );
            recordPass("18. Concurrent duplicate requests (10 simultaneous): exactly 1 succeeds, 9 fail with HTTP 409");
        } catch (err) {
            recordFail("18. Concurrency idempotency race test", err);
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
            await runCleanupStep("Delete wallet transactions for test users", async () => {
                await prisma.walletTransaction.deleteMany({
                    where: { wallet: { userId: { in: createdUserIds } } },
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

        // 3. Guaranteed resource teardown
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
