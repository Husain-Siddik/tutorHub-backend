const crypto = require("crypto");

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const CURRENT_VERSION = "v1";

const CANONICAL_BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Strictly parses and validates canonical Base64 according to RFC 4648.
 *
 * Requirements enforced:
 *  - Non-empty string
 *  - Standard padded Base64 length (must be multiple of 4)
 *  - Valid Base64 characters ([A-Za-z0-9+/] with up to 2 trailing '=')
 *  - Canonical trailing padding bits via strict round-trip equality
 *
 * @param {string} b64String - Serialized Base64 segment
 * @returns {Buffer} Decoded buffer
 */
const parseCanonicalBase64 = (b64String) => {
    if (
        typeof b64String !== "string" ||
        b64String.length === 0 ||
        b64String.length % 4 !== 0 ||
        !CANONICAL_BASE64_REGEX.test(b64String)
    ) {
        throw new Error("Invalid encrypted token format: segments must be valid canonical Base64");
    }

    const decoded = Buffer.from(b64String, "base64");

    // Canonical round-trip equality: rejects non-canonical trailing padding bits and incorrect padding
    if (decoded.toString("base64") !== b64String) {
        throw new Error("Invalid encrypted token format: segments must be valid canonical Base64");
    }

    return decoded;
};

/**
 * Strictly parses and validates a 32-byte encryption key from the environment.
 * Accepts:
 *  - 64-character hex string (32 bytes)
 *  - 44-character canonical Base64 string ending with '=' (32 bytes)
 *  - 32-byte raw UTF-8 string
 *
 * @param {string} rawKey - Raw value from environment variable
 * @param {string} envVarName - Variable name for unambiguous error reporting
 * @returns {Buffer} 32-byte key buffer
 */
const parseKeyBuffer = (rawKey, envVarName) => {
    if (!rawKey || typeof rawKey !== "string" || !rawKey.trim()) {
        throw new Error(`Configuration error: ${envVarName} is missing or empty`);
    }

    const trimmed = rawKey.trim();
    let keyBuffer;

    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
        keyBuffer = Buffer.from(trimmed, "hex");
    } else if (trimmed.endsWith("=") || trimmed.length === 44) {
        if (trimmed.length !== 44 || !/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) {
            throw new Error(`Configuration error: ${envVarName} has malformed Base64 encoding`);
        }
        const candidate = Buffer.from(trimmed, "base64");
        if (candidate.length !== 32 || candidate.toString("base64") !== trimmed) {
            throw new Error(`Configuration error: ${envVarName} is non-canonical or invalid Base64`);
        }
        keyBuffer = candidate;
    } else {
        keyBuffer = Buffer.from(trimmed, "utf8");
    }

    if (keyBuffer.length !== 32) {
        throw new Error(
            `Configuration error: ${envVarName} length invalid: expected exactly 32 bytes, got ${keyBuffer.length} bytes`
        );
    }

    return keyBuffer;
};

/**
 * Retrieves the dedicated 32-byte encryption key for refresh-token successor recovery.
 * Uses: TOKEN_ENCRYPTION_KEY
 * Fails closed in production, staging, development, and all non-test environments.
 *
 * @returns {Buffer} 32-byte key buffer
 */
const getRefreshTokenEncryptionKey = () => {
    const rawKey = process.env.TOKEN_ENCRYPTION_KEY;

    if (!rawKey || typeof rawKey !== "string" || !rawKey.trim()) {
        // Strict Fail-Closed in production, staging, development, and all non-test environments
        if (process.env.NODE_ENV !== "test") {
            throw new Error(
                "Configuration error: TOKEN_ENCRYPTION_KEY is missing or invalid. Production and staging environments require a dedicated 32-byte encryption key."
            );
        }

        // Test-only fallback: ONLY accessible when NODE_ENV is strictly "test"
        if (process.env.TEST_TOKEN_ENCRYPTION_KEY) {
            return parseKeyBuffer(process.env.TEST_TOKEN_ENCRYPTION_KEY, "TEST_TOKEN_ENCRYPTION_KEY");
        }
        return crypto.createHash("sha256").update(`test_refresh_token_fallback_${process.env.JWT_SECRET || "default_test_salt"}`).digest();
    }

    return parseKeyBuffer(rawKey, "TOKEN_ENCRYPTION_KEY");
};

/**
 * Retrieves the dedicated 32-byte encryption key for Google OAuth refresh and access tokens.
 * Uses: GOOGLE_TOKEN_ENCRYPTION_KEY
 * Fails closed in production, staging, development, and all non-test environments.
 *
 * @returns {Buffer} 32-byte key buffer
 */
const getGoogleEncryptionKey = () => {
    const rawKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;

    if (!rawKey || typeof rawKey !== "string" || !rawKey.trim()) {
        // Strict Fail-Closed in production, staging, development, and all non-test environments
        if (process.env.NODE_ENV !== "test") {
            throw new Error(
                "Configuration error: GOOGLE_TOKEN_ENCRYPTION_KEY is missing or invalid. Production and staging environments require a dedicated 32-byte encryption key."
            );
        }

        // Test-only fallback: ONLY accessible when NODE_ENV is strictly "test"
        if (process.env.TEST_GOOGLE_TOKEN_ENCRYPTION_KEY) {
            return parseKeyBuffer(process.env.TEST_GOOGLE_TOKEN_ENCRYPTION_KEY, "TEST_GOOGLE_TOKEN_ENCRYPTION_KEY");
        }
        return crypto.createHash("sha256").update(`test_google_oauth_fallback_${process.env.JWT_SECRET || "default_test_salt"}`).digest();
    }

    return parseKeyBuffer(rawKey, "GOOGLE_TOKEN_ENCRYPTION_KEY");
};

/**
 * Resolves the 32-byte key buffer strictly by purpose.
 *
 * @param {"TOKEN"|"REFRESH_TOKEN"|"GOOGLE"|"GOOGLE_OAUTH"} purpose
 * @returns {Buffer} 32-byte key buffer
 */
const resolveKeyByPurpose = (purpose) => {
    const normalized = (purpose || "TOKEN").toUpperCase().trim();
    if (normalized === "TOKEN" || normalized === "REFRESH_TOKEN" || normalized === "REFRESH") {
        return getRefreshTokenEncryptionKey();
    }
    if (normalized === "GOOGLE" || normalized === "GOOGLE_OAUTH" || normalized === "GOOGLE_TOKEN") {
        return getGoogleEncryptionKey();
    }
    throw new Error(
        `Unsupported encryption purpose: "${purpose}". Expected "TOKEN" (or "REFRESH_TOKEN") or "GOOGLE" (or "GOOGLE_OAUTH").`
    );
};

/**
 * Encrypts a plaintext string using AES-256-GCM.
 *
 * @param {string} plaintext - Non-empty plaintext string
 * @param {"TOKEN"|"GOOGLE"} [purpose="TOKEN"] - Encryption purpose
 * @returns {string} Serialized versioned format: v1:<ivB64>:<authTagB64>:<ciphertextB64>
 */
const encryptToken = (plaintext, purpose = "TOKEN") => {
    if (typeof plaintext !== "string" || plaintext.length === 0) {
        throw new Error("Invalid plaintext: token must be a non-empty string");
    }

    const key = resolveKeyByPurpose(purpose);
    const iv = crypto.randomBytes(IV_LENGTH_BYTES);

    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    const ciphertext = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    const ivB64 = iv.toString("base64");
    const authTagB64 = authTag.toString("base64");
    const ciphertextB64 = ciphertext.toString("base64");

    return `${CURRENT_VERSION}:${ivB64}:${authTagB64}:${ciphertextB64}`;
};

/**
 * Decrypts a versioned AES-256-GCM encrypted token string.
 *
 * @param {string} encryptedValue - Serialized format: v1:<ivB64>:<authTagB64>:<ciphertextB64>
 * @param {"TOKEN"|"GOOGLE"} [purpose="TOKEN"] - Decryption purpose
 * @returns {string} Decrypted plaintext token
 */
const decryptToken = (encryptedValue, purpose = "TOKEN") => {
    if (typeof encryptedValue !== "string" || encryptedValue.trim().length === 0) {
        throw new Error("Invalid encrypted token: must be a non-empty string");
    }

    const key = resolveKeyByPurpose(purpose);

    const parts = encryptedValue.split(":");
    if (parts.length !== 4) {
        throw new Error("Invalid encrypted token format: expected 4 segments (version:iv:tag:ciphertext)");
    }

    const [version, ivB64, authTagB64, ciphertextB64] = parts;

    if (version !== CURRENT_VERSION) {
        throw new Error(`Unsupported token encryption version: ${version}`);
    }

    if (!ivB64 || !authTagB64 || !ciphertextB64) {
        throw new Error("Invalid encrypted token format: missing required segments");
    }

    const iv = parseCanonicalBase64(ivB64);
    const authTag = parseCanonicalBase64(authTagB64);
    const ciphertext = parseCanonicalBase64(ciphertextB64);

    if (iv.length !== IV_LENGTH_BYTES) {
        throw new Error(`Invalid IV length: expected ${IV_LENGTH_BYTES} bytes, got ${iv.length} bytes`);
    }

    if (authTag.length !== AUTH_TAG_LENGTH_BYTES) {
        throw new Error(`Invalid auth tag length: expected ${AUTH_TAG_LENGTH_BYTES} bytes, got ${authTag.length} bytes`);
    }

    try {
        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
        decipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([
            decipher.update(ciphertext),
            decipher.final(),
        ]);
        return decrypted.toString("utf8");
    } catch (err) {
        // Suppress internal OpenSSL/Node error details and never leak token/ciphertext/key
        throw new Error("Failed to decrypt token: authentication failed or payload tampered");
    }
};

// Purpose-specific convenience wrappers
const encryptRefreshToken = (plaintext) => encryptToken(plaintext, "TOKEN");
const decryptRefreshToken = (ciphertext) => decryptToken(ciphertext, "TOKEN");

const encryptGoogleToken = (plaintext) => encryptToken(plaintext, "GOOGLE");
const decryptGoogleToken = (ciphertext) => decryptToken(ciphertext, "GOOGLE");

/**
 * Validates both dedicated encryption keys during application startup.
 * Fails closed if either key is missing or invalid in production/staging/development.
 *
 * @returns {{ tokenKeyValid: boolean, googleKeyValid: boolean }}
 */
const validateEncryptionKeys = () => {
    getRefreshTokenEncryptionKey();
    getGoogleEncryptionKey();
    return { tokenKeyValid: true, googleKeyValid: true };
};

module.exports = {
    encryptToken,
    decryptToken,
    encryptRefreshToken,
    decryptRefreshToken,
    encryptGoogleToken,
    decryptGoogleToken,
    getRefreshTokenEncryptionKey,
    getGoogleEncryptionKey,
    validateEncryptionKeys,
    parseKeyBuffer,
};
