const googleService = require("./google.service");
const { googleCallbackSchema } = require("./google.validation");

/**
 * Initiates Google OAuth connection flow for an authenticated tutor.
 * Creates an atomic, PostgreSQL-backed OAuth state record with a 10-minute expiration.
 */
const connectGoogle = async (req, res, next) => {
    try {
        const { url } = await googleService.generateConnectUrl(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Google OAuth authorization URL generated",
            data: {
                authorizationUrl: url,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Handles the Google OAuth callback redirect.
 * Atomically consumes the state in PostgreSQL (single-use / replay-proof),
 * verifies active tutor status, exchanges authorization code, verifies ID token,
 * and persists the Google account.
 */
const handleCallback = async (req, res, next) => {
    let stateToConsume = null;
    try {
        const validatedQuery = googleCallbackSchema.parse(req.query);
        stateToConsume = validatedQuery.state;

        if (validatedQuery.error) {
            // Safely consume the state so it cannot remain active or be reused
            if (stateToConsume) {
                try {
                    await googleService.consumeStateAndGetTutorId(stateToConsume);
                } catch (_) {
                    // Safe non-blocking consumption on error flow
                }
            }

            const isAccessDenied = validatedQuery.error === "access_denied";
            const error = new Error(
                isAccessDenied
                    ? "Google access was denied by user"
                    : "Google authorization failed"
            );
            error.statusCode = 400;
            error.code = isAccessDenied ? "access_denied" : "google_auth_failed";
            throw error;
        }

        if (!validatedQuery.code) {
            const error = new Error("Authorization code is missing from Google callback");
            error.statusCode = 400;
            error.code = "missing_code";
            throw error;
        }

        // 1. Atomically consume the OAuth state in PostgreSQL and verify active TUTOR
        const tutorId = await googleService.consumeStateAndGetTutorId(stateToConsume);

        // 2. Exchange authorization code for tokens
        const tokenData = await googleService.exchangeCodeForTokens(validatedQuery.code);

        // 3. Cryptographically verify Google ID token
        const verifiedUser = await googleService.verifyGoogleIdToken(tokenData.id_token);

        // 4. Securely persist or update Google account credentials with verified googleSub
        const account = await googleService.saveGoogleAccount(
            tutorId,
            verifiedUser.email,
            verifiedUser.sub,
            tokenData
        );

        // 5. Redirect to frontend if configured, otherwise respond with JSON
        if (process.env.FRONTEND_GOOGLE_SUCCESS_URL) {
            return res.redirect(process.env.FRONTEND_GOOGLE_SUCCESS_URL);
        }

        return res.status(200).json({
            success: true,
            message: "Google account successfully connected",
            data: {
                googleEmail: account.googleEmail,
                connectedAt: account.connectedAt,
            },
        });
    } catch (error) {
        if (process.env.FRONTEND_GOOGLE_ERROR_URL) {
            try {
                const redirectUrl = new URL(process.env.FRONTEND_GOOGLE_ERROR_URL);
                const safeErrorCode = error.code || "google_connection_failed";
                redirectUrl.searchParams.set("error", safeErrorCode);
                return res.redirect(redirectUrl.toString());
            } catch (_) {
                // If FRONTEND_GOOGLE_ERROR_URL is invalid, fall through to global error handler
            }
        }
        next(error);
    }
};

/**
 * Retrieves the Google account connection status for the authenticated tutor.
 */
const getStatus = async (req, res, next) => {
    try {
        const status = await googleService.getConnectionStatus(req.user.id);

        return res.status(200).json({
            success: true,
            data: status,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Disconnects and revokes Google account authorization for the authenticated tutor.
 */
const disconnectGoogle = async (req, res, next) => {
    try {
        await googleService.disconnectAccount(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Google account successfully disconnected and revoked",
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    connectGoogle,
    handleCallback,
    getStatus,
    disconnectGoogle,
};
