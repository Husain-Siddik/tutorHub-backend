const { expirePendingBookings } = require("./booking.service");

let intervalTimer = null;
let isTickRunning = false;
let currentTickPromise = null;

/**
 * Executes a single worker tick safely.
 * Prevents overlapping executions within the same process.
 */
const runWorkerTick = async (options = {}) => {
    if (isTickRunning) {
        return { skipped: true, reason: "ALREADY_RUNNING" };
    }

    isTickRunning = true;
    try {
        const result = await expirePendingBookings(options);
        return result;
    } catch (error) {
        console.error(
            "[BookingExpirationWorker] Error during worker tick:",
            error.message
        );
        return { error: error.message };
    } finally {
        isTickRunning = false;
    }
};

/**
 * Starts the periodic background worker.
 *
 * @param {number} [intervalMs=60000] - Interval between ticks in milliseconds
 */
const startBookingExpirationWorker = (intervalMs = 60000) => {
    if (intervalTimer) {
        return; // Already running
    }

    intervalTimer = setInterval(async () => {
        try {
            currentTickPromise = runWorkerTick();
            await currentTickPromise;
        } catch (err) {
            console.error(
                "[BookingExpirationWorker] Uncaught tick error:",
                err.message
            );
        } finally {
            currentTickPromise = null;
        }
    }, intervalMs);

    if (intervalTimer.unref) {
        intervalTimer.unref();
    }
};

/**
 * Gracefully stops the worker, clearing the interval and waiting for any active tick.
 */
const stopBookingExpirationWorker = async () => {
    if (intervalTimer) {
        clearInterval(intervalTimer);
        intervalTimer = null;
    }

    if (currentTickPromise) {
        try {
            await currentTickPromise;
        } catch {
            // Ignore error on shutdown
        }
    }
};

/**
 * Query worker status (primarily for monitoring and testing).
 */
const getWorkerStatus = () => {
    return {
        isActive: intervalTimer !== null,
        isTickRunning,
    };
};

module.exports = {
    runWorkerTick,
    startBookingExpirationWorker,
    stopBookingExpirationWorker,
    getWorkerStatus,
};
