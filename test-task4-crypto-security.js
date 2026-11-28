/**
 * Task 4.4 Comprehensive Cryptographic Security & Fail-Closed Hardening Test Suite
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

// Ensure NODE_ENV starts in test mode for initial module load
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-key-32-bytes-long!";

const prisma = require("./src/config/db");
const {
    encryptToken,
    decryptToken,
    encryptRefreshToken,
    decryptRefreshToken,
    encryptGoogleToken,
    decryptGoogleToken,
    getRefreshTokenEncryptionKey,
    getGoogleEncryptionKey,
    parseKeyBuffer,
} = require("./src/utils/crypto");

// Test key constants (32 bytes each)
const VALID_TOKEN_KEY_HEX = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"; // 64 hex chars = 32 bytes
const VALID_GOOGLE_KEY_HEX = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"; // 64 hex chars = 32 bytes
const VALID_BASE64_KEY = Buffer.from("11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff", "hex").toString("base64"); // 44 chars
const VALID_RAW_KEY = "12345678901234567890123456789012"; // 32 raw bytes

async function runCryptoSecurityTests() {
    console.log("=== RUNNING TASK 4.4 CRYPTOGRAPHIC SECURITY & FAIL-CLOSED TESTS ON TUTORHUB_TEST ===");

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

        // Save original environment
        const origEnv = { ...process.env };

        // ====================================================================
        // 1. Strict Key Validation (parseKeyBuffer)
        // ====================================================================
        // Valid 64-char hex
        const keyHex = parseKeyBuffer(VALID_TOKEN_KEY_HEX, "TOKEN_ENCRYPTION_KEY");
        assert.strictEqual(keyHex.length, 32);

        // Valid 44-char canonical base64
        const keyB64 = parseKeyBuffer(VALID_BASE64_KEY, "TOKEN_ENCRYPTION_KEY");
        assert.strictEqual(keyB64.length, 32);

        // Valid 32-byte raw UTF-8
        const keyRaw = parseKeyBuffer(VALID_RAW_KEY, "TOKEN_ENCRYPTION_KEY");
        assert.strictEqual(keyRaw.length, 32);

        // Rejections:
        // Empty string
        assert.throws(() => parseKeyBuffer("", "KEY"), /missing or empty/);
        assert.throws(() => parseKeyBuffer("   ", "KEY"), /missing or empty/);

        // Short key (16 bytes hex)
        assert.throws(() => parseKeyBuffer("0123456789abcdef", "KEY"), /length invalid/);

        // Long key (33 bytes)
        assert.throws(() => parseKeyBuffer("123456789012345678901234567890123", "KEY"), /length invalid/);

        // Non-canonical Base64 (illegal padding/chars)
        assert.throws(() => parseKeyBuffer("InvalidBase64Key==", "KEY"), /Base64/);

        recordPass("1. Strict key validation enforces exactly 32 bytes for Hex, canonical Base64, and raw UTF-8");

        // ====================================================================
        // 2. Production Fail-Closed Behavior: Missing Refresh Token Key
        // ====================================================================
        process.env.NODE_ENV = "production";
        delete process.env.TOKEN_ENCRYPTION_KEY;
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = VALID_GOOGLE_KEY_HEX;
        process.env.JWT_SECRET = "super-secret-jwt-key-32-bytes!!";

        assert.throws(
            () => getRefreshTokenEncryptionKey(),
            /Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid/
        );

        assert.throws(
            () => encryptRefreshToken("test-plaintext"),
            /Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid/
        );
        recordPass("2. Production fails closed when TOKEN_ENCRYPTION_KEY is missing (no silent fallback)");

        // ====================================================================
        // 3. Production Fail-Closed Behavior: Missing Google OAuth Key
        // ====================================================================
        process.env.NODE_ENV = "production";
        process.env.TOKEN_ENCRYPTION_KEY = VALID_TOKEN_KEY_HEX;
        delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
        process.env.JWT_SECRET = "super-secret-jwt-key-32-bytes!!";

        assert.throws(
            () => getGoogleEncryptionKey(),
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid/
        );

        assert.throws(
            () => encryptGoogleToken("test-plaintext"),
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid/
        );
        recordPass("3. Production fails closed when GOOGLE_TOKEN_ENCRYPTION_KEY is missing (no silent fallback)");

        // ====================================================================
        // 4. Staging Fail-Closed Behavior
        // ====================================================================
        process.env.NODE_ENV = "staging";
        delete process.env.TOKEN_ENCRYPTION_KEY;
        delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;

        assert.throws(
            () => getRefreshTokenEncryptionKey(),
            /Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid/
        );
        assert.throws(
            () => getGoogleEncryptionKey(),
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid/
        );
        recordPass("4. Staging fails closed when keys are missing (no insecure fallback)");

        // ====================================================================
        // 5. JWT_SECRET Alone Cannot Satisfy Production Encryption Requirements
        // ====================================================================
        process.env.NODE_ENV = "production";
        delete process.env.TOKEN_ENCRYPTION_KEY;
        delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
        process.env.JWT_SECRET = "very-long-production-jwt-secret-key-32b!";

        assert.throws(
            () => encryptRefreshToken("payload"),
            /Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid/
        );
        assert.throws(
            () => encryptGoogleToken("payload"),
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid/
        );
        recordPass("5. JWT_SECRET alone cannot satisfy production encryption requirements for either purpose");

        // ====================================================================
        // 6. Independent Keys & Cross-Purpose Fallback Prohibition
        // ====================================================================
        // TOKEN_ENCRYPTION_KEY set, GOOGLE_TOKEN_ENCRYPTION_KEY missing:
        // Google encryption must NOT silently fall back to TOKEN_ENCRYPTION_KEY
        process.env.NODE_ENV = "production";
        process.env.TOKEN_ENCRYPTION_KEY = VALID_TOKEN_KEY_HEX;
        delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;

        assert.throws(
            () => encryptGoogleToken("payload"),
            /Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid/
        );

        // GOOGLE_TOKEN_ENCRYPTION_KEY set, TOKEN_ENCRYPTION_KEY missing:
        // Refresh token encryption must NOT silently fall back to GOOGLE_TOKEN_ENCRYPTION_KEY
        delete process.env.TOKEN_ENCRYPTION_KEY;
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = VALID_GOOGLE_KEY_HEX;

        assert.throws(
            () => encryptRefreshToken("payload"),
            /Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid/
        );
        recordPass("6. No cross-purpose fallback: setting one key never satisfies the other key requirement");

        // ====================================================================
        // 7. Correct Round-Trip Encryption and Decryption for Both Purposes
        // ====================================================================
        process.env.NODE_ENV = "production";
        process.env.TOKEN_ENCRYPTION_KEY = VALID_TOKEN_KEY_HEX;
        process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = VALID_GOOGLE_KEY_HEX;

        const originalRefreshToken = "refresh_token_payload_xyz_1234567890";
        const originalGoogleToken = "google_oauth_refresh_token_abc_9876543210";

        // Refresh token round-trip
        const encRefreshToken = encryptRefreshToken(originalRefreshToken);
        assert(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(encRefreshToken));
        const decRefreshToken = decryptRefreshToken(encRefreshToken);
        assert.strictEqual(decRefreshToken, originalRefreshToken);

        // Google token round-trip
        const encGoogleToken = encryptGoogleToken(originalGoogleToken);
        assert(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(encGoogleToken));
        const decGoogleToken = decryptGoogleToken(encGoogleToken);
        assert.strictEqual(decGoogleToken, originalGoogleToken);

        recordPass("7. Correct round-trip authenticated encryption/decryption for both independent purposes");

        // ====================================================================
        // 8. Cross-Purpose Decryption Must Fail Closed (Key Isolation)
        // ====================================================================
        // Attempting to decrypt refresh token ciphertext using Google key
        assert.throws(
            () => decryptGoogleToken(encRefreshToken),
            /Failed to decrypt token: authentication failed or payload tampered/
        );

        // Attempting to decrypt Google token ciphertext using refresh token key
        assert.throws(
            () => decryptRefreshToken(encGoogleToken),
            /Failed to decrypt token: authentication failed or payload tampered/
        );
        recordPass("8. Cross-purpose decryption strictly fails closed with AEAD authentication failure");

        // ====================================================================
        // 9. Tampered Ciphertext & Tag Fail Closed (AEAD Integrity)
        // ====================================================================
        const parts = encRefreshToken.split(":");
        // Tamper with ciphertext segment
        const tamperedCiphertext = parts[3].slice(0, -2) + "==";
        const tamperedPayload = `${parts[0]}:${parts[1]}:${parts[2]}:${tamperedCiphertext}`;
        assert.throws(
            () => decryptRefreshToken(tamperedPayload),
            /authentication failed or payload tampered|segments must be valid canonical Base64/
        );

        // Tamper with authentication tag segment
        const tamperedTag = Buffer.from(crypto.randomBytes(16)).toString("base64");
        const tamperedTagPayload = `${parts[0]}:${parts[1]}:${tamperedTag}:${parts[3]}`;
        assert.throws(
            () => decryptRefreshToken(tamperedTagPayload),
            /authentication failed or payload tampered/
        );
        recordPass("9. Tampered ciphertext and tampered authentication tags fail closed without leakage");

        // ====================================================================
        // 10. Fresh Random IV for Every Operation
        // ====================================================================
        const enc1 = encryptRefreshToken("same-payload");
        const enc2 = encryptRefreshToken("same-payload");
        const iv1 = enc1.split(":")[1];
        const iv2 = enc2.split(":")[1];
        assert.notStrictEqual(iv1, iv2, "Each encryption must generate a unique random IV");
        assert.notStrictEqual(enc1, enc2, "Identical plaintext must yield distinct ciphertexts");
        recordPass("10. Fresh cryptographically secure random 12-byte IV for every encryption call");

        // Restore original environment
        for (const k of Object.keys(process.env)) {
            if (!(k in origEnv)) delete process.env[k];
        }
        Object.assign(process.env, origEnv);
        process.env.NODE_ENV = "test";

    } catch (err) {
        console.error("Test failure:", err);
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

runCryptoSecurityTests();
