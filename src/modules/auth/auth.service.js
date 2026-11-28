const prisma = require("../../config/db");
const bcrypt = require("bcrypt");
const {
    generateAccessToken,
    generateRefreshToken,
    verifyRefreshToken,
    hashToken,
} = require("../../utils/token");
const { encryptRefreshToken, decryptRefreshToken } = require("../../utils/crypto");

// Register User
const registerUser = async (userData) => {
    const { name, email, password, role } = userData;

    // Check existing email
    const existingUser = await prisma.user.findUnique({
        where: { email },
    });

    if (existingUser) {
        const error = new Error("Email is already registered");
        error.statusCode = 409;
        throw error;
    }

    // Password hashing
    const hashedPassword = await bcrypt.hash(password, 12);

    // Atomic: create user + wallet in a single transaction
    const user = await prisma.$transaction(async (tx) => {
        const newUser = await tx.user.create({
            data: {
                name,
                email,
                password: hashedPassword,
                role,
            },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                isActive: true,
                createdAt: true,
            },
        });

        const isStudent = role === "STUDENT";
        const initialCoins = isStudent ? 500n : 0n;

        const wallet = await tx.wallet.create({
            data: {
                userId: newUser.id,
                availableCoins: initialCoins,
                heldCoins: 0n,
            },
        });

        // Award one-time signup reward of 500 free coins strictly to newly registered students
        if (isStudent) {
            await tx.walletTransaction.create({
                data: {
                    walletId: wallet.id,
                    type: "ADMIN_CREDIT",
                    availableDelta: initialCoins,
                    heldDelta: 0n,
                    idempotencyKey: `signup_reward_${newUser.id}`,
                    note: "Initial signup reward: 500 free coins",
                    createdBy: newUser.id,
                },
            });
        }

        return newUser;
    });

    // Generate and persist initial Refresh Token
    const refreshData = generateRefreshToken(user);
    await prisma.refreshToken.create({
        data: {
            userId: user.id,
            tokenHash: refreshData.tokenHash,
            family: refreshData.family,
            expiresAt: refreshData.expiresAt,
        },
    });

    user.refreshToken = refreshData.token;
    return user;
};

// Login User
const loginUser = async (email, password) => {
    // Find user
    const user = await prisma.user.findUnique({
        where: { email },
    });

    if (!user) {
        const error = new Error("Invalid email or password");
        error.statusCode = 401;
        throw error;
    }

    // Check account status
    if (!user.isActive) {
        const error = new Error("Your account is inactive");
        error.statusCode = 403;
        throw error;
    }

    // Compare password
    const isPasswordValid = await bcrypt.compare(
        password,
        user.password
    );

    if (!isPasswordValid) {
        const error = new Error("Invalid email or password");
        error.statusCode = 401;
        throw error;
    }

    // Return user without password
    const { password: _, ...safeUser } = user;

    // Generate and persist new Refresh Token
    const refreshData = generateRefreshToken(safeUser);
    await prisma.refreshToken.create({
        data: {
            userId: safeUser.id,
            tokenHash: refreshData.tokenHash,
            family: refreshData.family,
            expiresAt: refreshData.expiresAt,
        },
    });

    safeUser.refreshToken = refreshData.token;
    return safeUser;
};

const RETRY_GRACE_WINDOW_MS = 15000; // 15-second grace window for legitimate network retries

// Rotate Refresh Token (Atomic Concurrency-Safe Rotation with Idempotent Retry & Replay Protection)
const rotateRefreshToken = async (rawRefreshToken) => {
    const { decoded, tokenHash } = verifyRefreshToken(rawRefreshToken);

    const result = await prisma.$transaction(async (tx) => {
        // Look up token to obtain its family and serialize on the family via advisory lock
        const lookup = await tx.refreshToken.findUnique({
            where: { tokenHash },
            select: { family: true },
        });

        if (!lookup) {
            const error = new Error("Invalid or unrecorded refresh token");
            error.statusCode = 401;
            throw error;
        }

        // Acquire deterministic transaction advisory lock on this token family
        await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtext('family:' || ${lookup.family}))
        `;

        // Acquire pessimistic row lock on the refresh token row
        const rows = await tx.$queryRaw`
            SELECT id, user_id, token_hash, family, is_revoked, consumed_at, successor_hash, encrypted_successor, expires_at
            FROM "refresh_tokens"
            WHERE "token_hash" = ${tokenHash}
            FOR UPDATE
        `;

        if (!rows || rows.length === 0) {
            const error = new Error("Invalid or unrecorded refresh token");
            error.statusCode = 401;
            throw error;
        }

        const record = rows[0];

        // 1. Token has already been revoked or consumed
        if (record.is_revoked) {
            const now = Date.now();
            const consumedAtMs = record.consumed_at ? new Date(record.consumed_at).getTime() : 0;
            const withinGracePeriod = (now - consumedAtMs) <= RETRY_GRACE_WINDOW_MS;

            // Safe legitimate retry recovery:
            // If within grace window, and successor exists and was never revoked or expired
            if (withinGracePeriod && record.successor_hash && record.encrypted_successor) {
                const successorRows = await tx.$queryRaw`
                    SELECT id, user_id, token_hash, family, is_revoked, expires_at
                    FROM "refresh_tokens"
                    WHERE "token_hash" = ${record.successor_hash}
                `;

                if (successorRows && successorRows.length > 0) {
                    const successor = successorRows[0];
                    if (!successor.is_revoked && new Date(successor.expires_at).getTime() > now) {
                        // Legitimate network retry / concurrent duplicate request!
                        // Safely recover the existing successor token using AEAD decryption
                        const recoveredToken = decryptRefreshToken(record.encrypted_successor);

                        const user = await tx.user.findUnique({
                            where: { id: record.user_id },
                            select: {
                                id: true,
                                name: true,
                                email: true,
                                role: true,
                                isActive: true,
                            },
                        });

                        if (!user || !user.isActive) {
                            const error = new Error("User account is inactive or no longer exists");
                            error.statusCode = 403;
                            throw error;
                        }

                        const newAccessToken = generateAccessToken(user);
                        return {
                            user,
                            accessToken: newAccessToken,
                            refreshToken: recoveredToken,
                        };
                    }
                }
            }

            // If retry grace period elapsed, or successor has itself been consumed/revoked:
            // This is a GENUINE REPLAY ATTACK! Revoke entire token family and commit.
            await tx.refreshToken.updateMany({
                where: { family: record.family },
                data: { isRevoked: true },
            });

            return { isReplay: true };
        }

        // 2. Token is active: check expiration
        if (new Date(record.expires_at).getTime() <= Date.now()) {
            const error = new Error("Refresh token has expired");
            error.statusCode = 401;
            throw error;
        }

        // 3. Check user account status
        const user = await tx.user.findUnique({
            where: { id: record.user_id },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                isActive: true,
            },
        });

        if (!user || !user.isActive) {
            const error = new Error("User account is inactive or no longer exists");
            error.statusCode = 403;
            throw error;
        }

        // 4. Generate successor token within same family and encrypt with authenticated AES-256-GCM
        const newRefreshData = generateRefreshToken(user, record.family);
        const encryptedSuccessor = encryptRefreshToken(newRefreshData.token);
        const consumedAt = new Date();

        // Atomically mark current token as consumed with successor tracking
        await tx.refreshToken.update({
            where: { id: record.id },
            data: {
                isRevoked: true,
                consumedAt,
                successorHash: newRefreshData.tokenHash,
                encryptedSuccessor,
            },
        });

        // Insert new successor token
        await tx.refreshToken.create({
            data: {
                userId: user.id,
                tokenHash: newRefreshData.tokenHash,
                family: newRefreshData.family,
                expiresAt: newRefreshData.expiresAt,
            },
        });

        const newAccessToken = generateAccessToken(user);

        return {
            user,
            accessToken: newAccessToken,
            refreshToken: newRefreshData.token,
        };
    });

    if (result && result.isReplay) {
        const error = new Error(
            "Refresh token reuse detected: token has already been consumed. All active sessions in this family have been terminated."
        );
        error.statusCode = 403;
        throw error;
    }

    return result;
};

// Revoke Refresh Token (Logout) - Atomic Family-Wide Revocation
const revokeRefreshToken = async (rawRefreshToken) => {
    const tokenToRevoke = typeof rawRefreshToken === "string" ? rawRefreshToken.trim() : "";
    if (!tokenToRevoke) {
        return { success: true, message: "Logged out successfully" };
    }

    const tokenHash = hashToken(tokenToRevoke);
    await prisma.$transaction(async (tx) => {
        const tokenRecord = await tx.refreshToken.findUnique({
            where: { tokenHash },
            select: { family: true },
        });

        if (!tokenRecord) {
            return;
        }

        // Acquire deterministic transaction advisory lock on this token family
        await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtext('family:' || ${tokenRecord.family}))
        `;

        await tx.refreshToken.updateMany({
            where: { family: tokenRecord.family },
            data: { isRevoked: true },
        });
    });

    return { success: true, message: "Logged out successfully" };
};

// Get Current Authenticated User (Auth Module /me)
const getMe = async (userId) => {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
            profileImage: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
            tutorProfile: {
                select: {
                    id: true,
                    bio: true,
                    hourlyRateCoins: true,
                    isVerified: true,
                },
            },
            wallet: {
                select: {
                    id: true,
                    availableCoins: true,
                    heldCoins: true,
                },
            },
        },
    });

    if (!user) {
        const error = new Error("User not found");
        error.statusCode = 404;
        throw error;
    }

    const formattedWallet = user.wallet
        ? {
              id: user.wallet.id,
              availableCoins: user.wallet.availableCoins.toString(),
              heldCoins: user.wallet.heldCoins.toString(),
              totalCoins: (
                  user.wallet.availableCoins + user.wallet.heldCoins
              ).toString(),
          }
        : null;

    return {
        ...user,
        wallet: formattedWallet,
    };
};

module.exports = {
    registerUser,
    loginUser,
    rotateRefreshToken,
    revokeRefreshToken,
    getMe,
};
