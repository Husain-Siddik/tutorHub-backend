/**
 * Task 4.6 Server Startup Encryption Key Validation Test Suite
 * Target Database: tutorhub_test ONLY
 */
const assert = require("assert");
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

// Set base test environment variables
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-key-32-bytes-long!";

const prisma = require("./src/config/db");
const { validateEncryptionKeys } = require("./src/utils/crypto");
const { startServer, gracefulShutdown, getServer } = require("./src/server");
const { getWorkerStatus } = require("./src/modules/booking/booking.worker");

// Valid test keys (64 hex characters = 32 bytes)
const VALID_TOKEN_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const VALID_GOOGLE_KEY = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

// Helper to query HTTP endpoints
function httpGet(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            let data = "";
            res.on("data", (chunk) => { data += chunk; });
            res.on("end", () => {
                resolve({ status: res.statusCode, data: JSON.parse(data) });
            });
        }).on("error", reject);
    });
}

async function runStartupValidationTests() {
    console.log("=== RUNNING TASK 4.6 SERVER STARTUP ENCRYPTION KEY VALIDATION TESTS ON TUTORHUB_TEST ===");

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

    const origEnv = { ...process.env };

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
        // 1. validateEncryptionKeys() directly succeeds with valid keys
        // ====================================================================
        process.env.NODE_ENV = "production";
        process.env.TOKEN_ENCRYPTION_KEY = VALID_TOKEN_KEY;
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = VALID_GOOGLE_KEY;

        const valResult = validateEncryptionKeys();
        assert.strictEqual(valResult.tokenKeyValid, true);
        assert.strictEqual(valResult.googleKeyValid, true);
        recordPass("1. validateEncryptionKeys() passes with valid 32-byte production keys");

        // ====================================================================
        // 2. Missing TOKEN_ENCRYPTION_KEY in production prevents startup
        // ====================================================================
        process.env.NODE_ENV = "production";
        delete process.env.TOKEN_ENCRYPTION_KEY;
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = VALID_GOOGLE_KEY;

        assert.throws(
            () => validateEncryptionKeys(),
            /Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid/
        );

        await assert.rejects(
            async () => { await startServer(0); },
            /Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid/
        );

        // Verify no server listening or worker active
        assert.strictEqual(getServer(), null, "No HTTP listener must survive startup failure");
        assert.strictEqual(getWorkerStatus().isActive, false, "No worker must survive startup failure");
        recordPass("2. Missing TOKEN_ENCRYPTION_KEY prevents server startup and leaves no active listener or worker");

        // ====================================================================
        // 3. Missing GOOGLE_TOKEN_ENCRYPTION_KEY in production prevents startup
        // ====================================================================
        process.env.NODE_ENV = "production";
        process.env.TOKEN_ENCRYPTION_KEY = VALID_TOKEN_KEY;
        delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;

        assert.throws(
            () => validateEncryptionKeys(),
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid/
        );

        await assert.rejects(
            async () => { await startServer(0); },
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid/
        );

        assert.strictEqual(getServer(), null, "No HTTP listener must survive startup failure");
        assert.strictEqual(getWorkerStatus().isActive, false, "No worker must survive startup failure");
        recordPass("3. Missing GOOGLE_TOKEN_ENCRYPTION_KEY prevents server startup and leaves no active listener or worker");

        // ====================================================================
        // 4. Invalid key length prevents startup
        // ====================================================================
        process.env.NODE_ENV = "production";
        process.env.TOKEN_ENCRYPTION_KEY = "0123456789abcdef"; // 16 bytes hex instead of 32
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = VALID_GOOGLE_KEY;

        assert.throws(
            () => validateEncryptionKeys(),
            /Configuration error: TOKEN_ENCRYPTION_KEY length invalid: expected exactly 32 bytes/
        );

        await assert.rejects(
            async () => { await startServer(0); },
            /Configuration error: TOKEN_ENCRYPTION_KEY length invalid/
        );

        assert.strictEqual(getServer(), null);
        assert.strictEqual(getWorkerStatus().isActive, false);
        recordPass("4. Invalid key length (16 bytes) prevents server startup and fails closed");

        // ====================================================================
        // 5. Invalid Base64 encoding prevents startup
        // ====================================================================
        process.env.NODE_ENV = "production";
        process.env.TOKEN_ENCRYPTION_KEY = VALID_TOKEN_KEY;
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = "NonCanonicalBase64KeyWithIllegalPadding==";

        assert.throws(
            () => validateEncryptionKeys(),
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY/
        );

        await assert.rejects(
            async () => { await startServer(0); },
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY/
        );

        assert.strictEqual(getServer(), null);
        assert.strictEqual(getWorkerStatus().isActive, false);
        recordPass("5. Invalid Base64 encoding prevents server startup and fails closed");

        // ====================================================================
        // 6. Valid keys allow successful server startup & clean shutdown
        // ====================================================================
        process.env.NODE_ENV = "test";
        process.env.TOKEN_ENCRYPTION_KEY = VALID_TOKEN_KEY;
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = VALID_GOOGLE_KEY;

        const serverInstance = await startServer(0);
        assert(serverInstance, "Server must be instantiated");
        assert(serverInstance.listening, "Server must be listening on assigned port");
        assert.strictEqual(getWorkerStatus().isActive, true, "Worker must be running");

        const port = serverInstance.address().port;
        const healthRes = await httpGet(`http://127.0.0.1:${port}/api/health`);
        assert.strictEqual(healthRes.status, 200);
        assert.strictEqual(healthRes.data.message, "TutorHub API is running");

        // Graceful shutdown
        await gracefulShutdown();
        assert.strictEqual(getServer(), null, "Server reference cleared after graceful shutdown");
        assert.strictEqual(getWorkerStatus().isActive, false, "Worker stopped after graceful shutdown");
        recordPass("6. Valid keys allow successful server startup, health endpoint response, and clean graceful shutdown");

        // Restore original environment
        for (const k of Object.keys(process.env)) {
            if (!(k in origEnv)) delete process.env[k];
        }
        Object.assign(process.env, origEnv);
        process.env.NODE_ENV = "test";

    } catch (err) {
        console.error("Test execution failed:", err);
        failedCount++;
    }

    // Teardown verification
    const googleAccountsCount = await prisma.googleAccount.count();
    const refreshTokensCount = await prisma.refreshToken.count();
    assert.strictEqual(googleAccountsCount, 0, "No leftover google_accounts");
    assert.strictEqual(refreshTokensCount, 0, "No leftover refresh_tokens");
    await prisma.$disconnect();

    console.log("\n=======================================================");
    console.log(`TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED (TOTAL: ${passedCount + failedCount})`);
    console.log("=======================================================\n");

    if (failedCount > 0) {
        process.exit(1);
    }
}

runStartupValidationTests();
