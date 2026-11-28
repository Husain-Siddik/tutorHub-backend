const jwt = require("jsonwebtoken");
const crypto = require("crypto");

const getJwtSecret = () => {
    if (!process.env.JWT_SECRET) {
        throw new Error("JWT_SECRET is missing in .env");
    }
    return process.env.JWT_SECRET;
};

const getRefreshSecret = () => {
    return process.env.JWT_REFRESH_SECRET || getJwtSecret();
};

const generateAccessToken = (user) => {
    return jwt.sign(
        {
            sub: user.id,
            role: user.role,
        },
        getJwtSecret(),
        {
            expiresIn: process.env.JWT_EXPIRES_IN || "1d",
        }
    );
};

const hashToken = (token) => {
    return crypto.createHash("sha256").update(token).digest("hex");
};

/**
 * Generates a signed Refresh Token and its SHA-256 hash for database tracking.
 *
 * @param {object} user - User record ({ id, role })
 * @param {string} [existingFamily] - Existing token family UUID for rotation
 * @returns {{ token: string, tokenHash: string, family: string, expiresAt: Date }}
 */
const generateRefreshToken = (user, existingFamily = null) => {
    const family = existingFamily || crypto.randomUUID();
    const jti = crypto.randomUUID();

    const expiresInDays = 7;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const token = jwt.sign(
        {
            sub: user.id,
            role: user.role,
            family,
            jti,
        },
        getRefreshSecret(),
        {
            expiresIn: `${expiresInDays}d`,
        }
    );

    const tokenHash = hashToken(token);

    return {
        token,
        tokenHash,
        family,
        expiresAt,
    };
};

/**
 * Verifies and decodes a Refresh Token string.
 *
 * @param {string} token
 * @returns {{ decoded: object, tokenHash: string }}
 */
const verifyRefreshToken = (token) => {
    if (!token || typeof token !== "string") {
        const error = new Error("Refresh token is required");
        error.statusCode = 400;
        throw error;
    }

    try {
        const decoded = jwt.verify(token, getRefreshSecret());
        const tokenHash = hashToken(token);
        return { decoded, tokenHash };
    } catch (err) {
        const error = new Error("Invalid or expired refresh token");
        error.statusCode = 401;
        throw error;
    }
};

module.exports = {
    generateAccessToken,
    generateRefreshToken,
    verifyRefreshToken,
    hashToken,
};
