const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const prisma = require("../../config/db");
const { encryptGoogleToken, decryptGoogleToken } = require("../../utils/crypto");

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";

const REQUIRED_SCOPES = [
    "openid",
    "email",
    "https://www.googleapis.com/auth/calendar.events",
];

// In-memory cache for Google JWKS public keys
let jwksCache = {
    keys: [],
    expiresAt: 0,
};

/**
 * Fetches and caches Google's published public keys for ID token verification.
 * Supports forced refresh upon key lookup miss (Google key rotation).
 *
 * @param {Object} [options]
 * @param {boolean} [options.forceRefresh=false] - Bypass cache and refetch from Google
 * @returns {Promise<Array<Object>>} Array of JWK objects
 */
const getGooglePublicKeys = async ({ forceRefresh = false } = {}) => {
    const now = Date.now();
    if (!forceRefresh && jwksCache.keys.length > 0 && jwksCache.expiresAt > now) {
        return jwksCache.keys;
    }

    let response;
    try {
        response = await fetch(GOOGLE_JWKS_ENDPOINT, {
            signal: AbortSignal.timeout(10000),
        });
    } catch (networkErr) {
        const error = new Error(`Failed to contact Google JWKS endpoint: ${networkErr.message}`);
        error.statusCode = 502;
        throw error;
    }

    if (!response.ok) {
        const error = new Error(`Failed to fetch Google public keys: ${response.status} ${response.statusText}`);
        error.statusCode = 502;
        throw error;
    }

    const data = await response.json();
    if (!data.keys || !Array.isArray(data.keys)) {
        const error = new Error("Malformed Google JWKS response");
        error.statusCode = 502;
        throw error;
    }

    jwksCache = {
        keys: data.keys,
        expiresAt: now + 60 * 60 * 1000, // 1 hour TTL
    };

    return jwksCache.keys;
};

/**
 * Manually sets JWKS cache (primarily used for unit testing).
 *
 * @param {Array<Object>} keys - JWK array
 * @param {number} [ttlMs=3600000] - Cache TTL in ms
 */
const setJwksCacheForTesting = (keys, ttlMs = 3600000) => {
    jwksCache = {
        keys: Array.isArray(keys) ? keys : [],
        expiresAt: Date.now() + ttlMs,
    };
};

/**
 * Generates a high-entropy OAuth state, stores only its SHA-256 hash in PostgreSQL
 * with a 10-minute expiration, and constructs the Google OAuth authorization URL.
 *
 * @param {string} tutorId - Authenticated tutor UUID
 * @returns {Promise<{ url: string, state: string }>}
 */
const generateConnectUrl = async (tutorId) => {
    if (!tutorId) {
        const error = new Error("Tutor ID is required to initiate connection");
        error.statusCode = 400;
        throw error;
    }

    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_REDIRECT_URI) {
        const error = new Error("Google OAuth configuration is incomplete on server");
        error.statusCode = 500;
        throw error;
    }

    // 1. Generate cryptographically secure random state with 32 bytes (256 bits) of entropy
    const rawState = crypto.randomBytes(32).toString("base64url");

    // 2. Compute SHA-256 hash of the raw state (raw state is NEVER stored in database or logs)
    const stateHash = crypto.createHash("sha256").update(rawState).digest("hex");

    // 3. Store only the state hash, tutor user ID, and 10-minute expiration in PostgreSQL
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await prisma.oAuthState.create({
        data: {
            userId: tutorId,
            stateHash,
            expiresAt,
        },
    });

    // 4. Construct authorization URL with raw state
    const queryParams = new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        redirect_uri: process.env.GOOGLE_REDIRECT_URI,
        response_type: "code",
        scope: REQUIRED_SCOPES.join(" "),
        access_type: "offline",
        prompt: "consent",
        state: rawState,
    });

    return {
        url: `${GOOGLE_AUTH_ENDPOINT}?${queryParams.toString()}`,
        state: rawState,
    };
};

/**
 * Atomically consumes an OAuth state in PostgreSQL using DELETE ... RETURNING user_id.
 * Exactly one concurrent request can succeed; all replays return 0 rows and fail.
 * Rechecks that the tutor exists, is active, and possesses the TUTOR role.
 *
 * @param {string} rawState - Raw OAuth state received from Google callback
 * @returns {Promise<string>} Bound tutor ID
 */
const consumeStateAndGetTutorId = async (rawState) => {
    if (!rawState || typeof rawState !== "string" || rawState.trim().length === 0) {
        const error = new Error("OAuth state is required");
        error.statusCode = 400;
        throw error;
    }

    // Compute SHA-256 hash
    const stateHash = crypto.createHash("sha256").update(rawState).digest("hex");

    // Atomically delete and return user_id where state_hash matches and has not expired
    const consumed = await prisma.$queryRaw`
        DELETE FROM oauth_states
        WHERE state_hash = ${stateHash}
          AND expires_at > NOW()
        RETURNING user_id;
    `;

    if (!consumed || consumed.length === 0) {
        const error = new Error("OAuth state is invalid, expired, or has already been used");
        error.statusCode = 400;
        throw error;
    }

    const tutorId = consumed[0].user_id;

    // Validate tutor identity and role in database
    const tutor = await prisma.user.findUnique({
        where: { id: tutorId },
        select: { id: true, role: true, isActive: true },
    });

    if (!tutor) {
        const error = new Error("Tutor user not found");
        error.statusCode = 404;
        throw error;
    }

    if (!tutor.isActive) {
        const error = new Error("Tutor account is inactive");
        error.statusCode = 403;
        throw error;
    }

    if (tutor.role !== "TUTOR") {
        const error = new Error("Only tutors are permitted to connect Google accounts");
        error.statusCode = 403;
        throw error;
    }

    return tutor.id;
};

/**
 * Deletes expired OAuth state records from PostgreSQL.
 * Designed to be called periodically by a background worker or cleanup job.
 *
 * @returns {Promise<{ count: number }>} Number of cleaned records
 */
const cleanupExpiredOAuthStates = async () => {
    const result = await prisma.oAuthState.deleteMany({
        where: {
            expiresAt: {
                lt: new Date(),
            },
        },
    });
    return { count: result.count };
};

/**
 * Exchanges authorization code for Google tokens.
 *
 * @param {string} code - Authorization code from Google
 * @param {Object} [options] - Optional custom fetcher for testing
 * @returns {Promise<Object>} Token response payload
 */
const exchangeCodeForTokens = async (code, options = {}) => {
    if (!code || typeof code !== "string") {
        const error = new Error("Authorization code is required");
        error.statusCode = 400;
        throw error;
    }

    if (
        !process.env.GOOGLE_CLIENT_ID ||
        !process.env.GOOGLE_CLIENT_SECRET ||
        !process.env.GOOGLE_REDIRECT_URI
    ) {
        const error = new Error("Google OAuth configuration is incomplete on server");
        error.statusCode = 500;
        throw error;
    }

    const fetchFn = options.fetchFn || fetch;

    const body = new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: process.env.GOOGLE_REDIRECT_URI,
        grant_type: "authorization_code",
    }).toString();

    let response;
    try {
        response = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body,
            signal: AbortSignal.timeout(10000),
        });
    } catch (networkErr) {
        const error = new Error(`Failed to contact Google token endpoint: ${networkErr.message}`);
        error.statusCode = 502;
        throw error;
    }

    if (!response.ok) {
        const error = new Error(`Google token exchange failed: ${response.status} ${response.statusText}`);
        error.statusCode = 400;
        throw error;
    }

    const tokenData = await response.json();
    if (!tokenData || typeof tokenData !== "object" || !tokenData.id_token) {
        const error = new Error("Invalid token response from Google: missing ID token");
        error.statusCode = 502;
        throw error;
    }

    return tokenData;
};

/**
 * Verifies Google ID token against Google's published RS256 public keys.
 * Handles key rotation by performing a single forced JWKS refresh on cache miss.
 * Validates issuer, audience, expiration, subject, and verified email.
 *
 * @param {string} idToken - Raw Google ID token JWT
 * @param {Object} [options] - Optional test injection (keys, publicKey, fetchFn)
 * @returns {Promise<{ email: string, sub: string }>}
 */
const verifyGoogleIdToken = async (idToken, options = {}) => {
    if (!idToken || typeof idToken !== "string") {
        const error = new Error("Google ID token is required");
        error.statusCode = 400;
        throw error;
    }

    const parts = idToken.split(".");
    if (parts.length !== 3) {
        const error = new Error("Malformed Google ID token");
        error.statusCode = 400;
        throw error;
    }

    let header;
    try {
        header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    } catch (e) {
        const error = new Error("Invalid Google ID token header");
        error.statusCode = 400;
        throw error;
    }

    if (!header || header.alg !== "RS256" || !header.kid) {
        const error = new Error("Unsupported Google ID token header (RS256 and kid required)");
        error.statusCode = 400;
        throw error;
    }

    let keyObject;

    if (options.publicKey) {
        keyObject = options.publicKey;
    } else {
        let keys = options.keys || (await getGooglePublicKeys());
        let matchingJwk = keys.find((k) => k.kid === header.kid);

        // JWKS Cache Rotation Fix: If kid is not found in cache, force one fresh fetch from Google
        if (!matchingJwk && !options.keys) {
            keys = await getGooglePublicKeys({ forceRefresh: true });
            matchingJwk = keys.find((k) => k.kid === header.kid);
        }

        if (!matchingJwk) {
            const error = new Error(`No matching Google public key found for kid: ${header.kid}`);
            error.statusCode = 400;
            throw error;
        }

        try {
            keyObject = crypto.createPublicKey({ key: matchingJwk, format: "jwk" });
        } catch (keyErr) {
            const error = new Error("Failed to parse Google JWK public key");
            error.statusCode = 502;
            throw error;
        }
    }

    let payload;
    try {
        payload = jwt.verify(idToken, keyObject, {
            algorithms: ["RS256"],
            audience: process.env.GOOGLE_CLIENT_ID,
            issuer: ["https://accounts.google.com", "accounts.google.com"],
        });
    } catch (jwtErr) {
        const error = new Error(`Google ID token verification failed: ${jwtErr.message}`);
        error.statusCode = 400;
        throw error;
    }

    if (!payload.sub || typeof payload.sub !== "string") {
        const error = new Error("Google ID token missing valid subject claim");
        error.statusCode = 400;
        throw error;
    }

    if (!payload.email || typeof payload.email !== "string") {
        const error = new Error("Google ID token missing valid email claim");
        error.statusCode = 400;
        throw error;
    }

    if (payload.email_verified !== true && payload.email_verified !== "true") {
        const error = new Error("Google account email is not verified by Google");
        error.statusCode = 403;
        throw error;
    }

    return {
        email: payload.email.toLowerCase(),
        sub: payload.sub,
    };
};

/**
 * Validates that all required OAuth scopes were granted by the tutor.
 *
 * @param {string} scopeString - Space-separated scopes from Google token response
 * @returns {Array<string>} Array of granted scopes
 */
const validateScopes = (scopeString) => {
    const grantedScopes =
        typeof scopeString === "string"
            ? scopeString
                  .split(" ")
                  .map((s) => s.trim())
                  .filter(Boolean)
            : [];

    const hasCalendar =
        grantedScopes.includes("https://www.googleapis.com/auth/calendar.events") ||
        grantedScopes.includes("https://www.googleapis.com/auth/calendar");

    const hasEmail =
        grantedScopes.includes("email") ||
        grantedScopes.includes("https://www.googleapis.com/auth/userinfo.email");

    const hasOpenid = grantedScopes.includes("openid");

    if (!hasCalendar || !hasEmail || !hasOpenid) {
        const error = new Error(
            "Insufficient Google OAuth permissions granted. Calendar and email access are required."
        );
        error.statusCode = 403;
        throw error;
    }

    return grantedScopes;
};

/**
 * Securely persists or updates the tutor's GoogleAccount record.
 * Enforces immutable Google identity ownership:
 *  - Validates and stores googleSub.
 *  - Allows the same tutor to reconnect the same Google account.
 *  - Allows the same tutor to replace their connected Google account.
 *  - Rejects connecting a Google account already owned by another tutor (HTTP 409).
 *  - Catches Prisma unique constraint errors (P2002) for race safety.
 *  - Reuses existing refresh token ONLY if googleSub matches the incoming account.
 *  - Rejects account replacement if Google does not supply a new refresh token.
 *  - Never exposes refresh tokens.
 *
 * @param {string} tutorId - Tutor UUID
 * @param {string} verifiedEmail - Verified Google email
 * @param {string} googleSub - Google subject identifier (sub)
 * @param {Object} tokenData - Token response payload from Google
 * @returns {Promise<Object>} Persisted GoogleAccount record
 */
const saveGoogleAccount = async (tutorId, verifiedEmail, googleSub, tokenData) => {
    if (!tutorId || typeof tutorId !== "string" || !tutorId.trim()) {
        const error = new Error("Tutor ID is required to save Google account");
        error.statusCode = 400;
        throw error;
    }

    if (!verifiedEmail || typeof verifiedEmail !== "string" || !verifiedEmail.trim()) {
        const error = new Error("Verified Google email is required");
        error.statusCode = 400;
        throw error;
    }

    if (!googleSub || typeof googleSub !== "string" || !googleSub.trim()) {
        const error = new Error("Google subject identifier (sub) is required");
        error.statusCode = 400;
        throw error;
    }

    const cleanSub = googleSub.trim();
    if (cleanSub.length > 255) {
        const error = new Error(
            "Google subject identifier (sub) exceeds maximum length of 255 characters"
        );
        error.statusCode = 400;
        throw error;
    }
    const cleanEmail = verifiedEmail.trim().toLowerCase();
    const grantedScopes = validateScopes(tokenData?.scope);

    // 1. Cross-Tutor Ownership Check: Prevent connecting a Google account already bound to another tutor
    const existingWithSub = await prisma.googleAccount.findUnique({
        where: { googleSub: cleanSub },
        select: { userId: true },
    });

    if (existingWithSub && existingWithSub.userId !== tutorId) {
        const error = new Error("This Google account is already connected to another tutor profile");
        error.statusCode = 409;
        throw error;
    }

    // 2. Existing Account for this Tutor (reconnect vs account replacement)
    const existingForTutor = await prisma.googleAccount.findUnique({
        where: { userId: tutorId },
        select: { googleSub: true, refreshTokenEncrypted: true },
    });

    let encryptedRefreshToken;

    if (tokenData && tokenData.refresh_token && typeof tokenData.refresh_token === "string" && tokenData.refresh_token.trim().length > 0) {
        encryptedRefreshToken = encryptGoogleToken(tokenData.refresh_token.trim());
    } else {
        // Handle reconnection without a new refresh token:
        // ONLY allow reuse if the tutor previously connected the EXACT same googleSub
        if (existingForTutor && existingForTutor.googleSub === cleanSub && existingForTutor.refreshTokenEncrypted) {
            encryptedRefreshToken = existingForTutor.refreshTokenEncrypted;
        } else if (existingForTutor && existingForTutor.googleSub !== cleanSub) {
            const error = new Error(
                "Connecting a different Google account requires a new refresh token. Please reconnect with consent prompt."
            );
            error.statusCode = 400;
            throw error;
        } else {
            const error = new Error(
                "Google did not provide a refresh token and no prior valid token exists. Please reconnect with consent prompt."
            );
            error.statusCode = 400;
            throw error;
        }
    }

    // 3. Atomically Upsert GoogleAccount with P2002 Concurrency Conflict Guard
    try {
        const account = await prisma.googleAccount.upsert({
            where: { userId: tutorId },
            create: {
                userId: tutorId,
                googleSub: cleanSub,
                googleEmail: cleanEmail,
                refreshTokenEncrypted: encryptedRefreshToken,
                scopes: grantedScopes,
            },
            update: {
                googleSub: cleanSub,
                googleEmail: cleanEmail,
                refreshTokenEncrypted: encryptedRefreshToken,
                scopes: grantedScopes,
                updatedAt: new Date(),
            },
            select: {
                id: true,
                userId: true,
                googleSub: true,
                googleEmail: true,
                scopes: true,
                connectedAt: true,
                updatedAt: true,
            },
        });

        return account;
    } catch (dbError) {
        // Handle race-condition collisions on google_sub unique constraint
        if (dbError && dbError.code === "P2002") {
            const target = Array.isArray(dbError.meta?.target)
                ? dbError.meta.target.join(", ")
                : String(dbError.meta?.target || "");
            const fullErrorText = `${target} ${dbError.message || ""} ${dbError.meta?.driverAdapterError?.cause?.originalMessage || ""}`;

            if (
                fullErrorText.includes("google_sub") ||
                fullErrorText.includes("googleSub") ||
                fullErrorText.includes("uq_google_accounts_google_sub")
            ) {
                const conflictError = new Error(
                    "This Google account is already connected to another tutor profile"
                );
                conflictError.statusCode = 409;
                throw conflictError;
            }
        }
        // Do not mask unrelated database errors
        throw dbError;
    }
};

/**
 * Retrieves the connection status of the tutor's Google account.
 * Never returns the encrypted refresh token.
 *
 * @param {string} tutorId - Tutor UUID
 * @returns {Promise<Object>} Status object
 */
const getConnectionStatus = async (tutorId) => {
    const account = await prisma.googleAccount.findUnique({
        where: { userId: tutorId },
        select: {
            googleEmail: true,
            scopes: true,
            connectedAt: true,
            updatedAt: true,
        },
    });

    if (!account) {
        return {
            isConnected: false,
            googleEmail: null,
            scopes: [],
            connectedAt: null,
        };
    }

    return {
        isConnected: true,
        googleEmail: account.googleEmail,
        scopes: account.scopes,
        connectedAt: account.connectedAt,
    };
};

/**
 * Disconnects the tutor's Google account and revokes the refresh token at Google.
 * If revocation fails due to a network/remote server error, aborts without deleting
 * the local record and does NOT falsely claim remote revocation succeeded.
 *
 * @param {string} tutorId - Tutor UUID
 * @param {Object} [options] - Optional custom revocation fetcher for testing
 * @returns {Promise<{ success: boolean }>}
 */
const disconnectAccount = async (tutorId, options = {}) => {
    const account = await prisma.googleAccount.findUnique({
        where: { userId: tutorId },
    });

    if (!account) {
        const error = new Error("Google account is not connected");
        error.statusCode = 404;
        throw error;
    }

    // Decrypt the stored refresh token
    const plainRefreshToken = decryptGoogleToken(account.refreshTokenEncrypted);

    const fetchFn = options.fetchFn || fetch;

    try {
        const revokeResponse = await fetchFn(GOOGLE_REVOKE_ENDPOINT, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ token: plainRefreshToken }).toString(),
            signal: AbortSignal.timeout(10000),
        });

        // 200 OK: successfully revoked
        // 400 Bad Request with "invalid_token": token was already revoked remotely by the user
        let revocationSucceeded = revokeResponse.ok;
        if (!revocationSucceeded && revokeResponse.status === 400) {
            try {
                const errData = await revokeResponse.clone().json();
                if (errData.error === "invalid_token") {
                    revocationSucceeded = true;
                }
            } catch (_) {
                // Ignore JSON parse failure and treat as non-revoked
            }
        }

        if (!revocationSucceeded) {
            const error = new Error(
                `Google token revocation failed remotely with status ${revokeResponse.status}`
            );
            error.statusCode = 502;
            throw error;
        }
    } catch (networkErr) {
        if (networkErr.statusCode) throw networkErr;
        const error = new Error(
            `Unable to contact Google for token revocation: ${networkErr.message}`
        );
        error.statusCode = 502;
        throw error;
    }

    // Only delete local record after remote revocation succeeds
    await prisma.googleAccount.delete({
        where: { userId: tutorId },
    });

    return { success: true };
};

module.exports = {
    generateConnectUrl,
    consumeStateAndGetTutorId,
    cleanupExpiredOAuthStates,
    exchangeCodeForTokens,
    verifyGoogleIdToken,
    validateScopes,
    saveGoogleAccount,
    getConnectionStatus,
    disconnectAccount,
    setJwksCacheForTesting,
};
