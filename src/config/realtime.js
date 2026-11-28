const parseDatabaseName = (databaseUrl) => {
    if (!databaseUrl || typeof databaseUrl !== "string") {
        return null;
    }

    try {
        const parsed = new URL(databaseUrl);
        const dbName = parsed.pathname.replace(/^\/+/, "").trim();
        return dbName || null;
    } catch {
        return null;
    }
};

const createRealtimeUnavailableError = (message = "Neon Realtime is not configured on this server") => {
    const error = new Error(message);
    error.statusCode = 503;
    return error;
};

let realtimeSdkPromise = null;
let realtimeInstance = null;
let cachedConfigKey = null;

/**
 * Resolves and validates Neon Realtime configuration from environment variables.
 * Never logs or exposes secret values.
 */
const getRealtimeConfig = () => {
    const secret = process.env.NEON_REALTIME_SECRET?.trim();
    const db =
        process.env.NEON_REALTIME_DB?.trim() ||
        parseDatabaseName(process.env.DATABASE_URL) ||
        process.env.DB_NAME?.trim();

    if (!secret || !db) {
        throw createRealtimeUnavailableError();
    }

    return {
        secret,
        db,
        debugMode: process.env.NODE_ENV === "development",
    };
};

/**
 * Lazily loads the ESM `@neon/realtime/server` package and returns a singleton
 * Realtime instance along with `rawSql` and `pgParam` helpers.
 */
const getRealtimeServer = async () => {
    const { secret, db, debugMode } = getRealtimeConfig();
    const configKey = `${db}:${debugMode ? "1" : "0"}:${secret.length}`;

    if (!realtimeSdkPromise) {
        realtimeSdkPromise = import("@neon/realtime/server").catch((err) => {
            realtimeSdkPromise = null;
            throw err;
        });
    }

    const sdk = await realtimeSdkPromise;

    if (!realtimeInstance || cachedConfigKey !== configKey) {
        realtimeInstance = sdk.createRealtime({
            secret,
            db,
            debugMode,
        });
        cachedConfigKey = configKey;
    }

    return {
        realtime: realtimeInstance,
        rawSql: sdk.rawSql,
        pgParam: sdk.pgParam,
    };
};

module.exports = {
    getRealtimeServer,
    createRealtimeUnavailableError,
};
