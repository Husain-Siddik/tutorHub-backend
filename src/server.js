
require("dotenv").config();

const app = require("./app");
const prisma = require("./config/db");
const {
    startBookingExpirationWorker,
    stopBookingExpirationWorker,
} = require("./modules/booking/booking.worker");
const { validateEncryptionKeys } = require("./utils/crypto");

const PORT = process.env.PORT || 5000;

let server = null;

const startServer = async (port = PORT) => {
    try {
        // 1. Validate dedicated encryption keys BEFORE opening listening port or starting workers
        validateEncryptionKeys();
        console.log("Encryption keys validated successfully!");

        // 2. Database connection
        await prisma.$connect();
        console.log("PostgreSQL connected successfully!");
        console.log("Prisma Client connected successfully!");

        // 3. Start background worker for pending booking expiration
        const intervalMs = process.env.BOOKING_EXPIRATION_INTERVAL_MS
            ? parseInt(process.env.BOOKING_EXPIRATION_INTERVAL_MS, 10)
            : 60000;
        startBookingExpirationWorker(intervalMs);

        // 4. Start HTTP listener
        server = await new Promise((resolve, reject) => {
            const s = app.listen(port, () => {
                const assignedPort = s.address() ? s.address().port : port;
                console.log(`TutorHub server running on port ${assignedPort}`);
                resolve(s);
            });
            s.on("error", reject);
        });

        return server;
    } catch (error) {
        console.error("Server startup failed:", error.message);

        // Ensure cleanup if failure occurred after partial initialization
        try {
            await stopBookingExpirationWorker();
            if (server) {
                await new Promise((resolve) => server.close(resolve));
                server = null;
            }
            await prisma.$disconnect();
        } catch (_) {}

        if (require.main === module) {
            process.exit(1);
        }
        throw error;
    }
};

const gracefulShutdown = async (signal) => {
    if (signal) {
        console.log(`Received ${signal}. Starting graceful shutdown...`);
    }
    try {
        await stopBookingExpirationWorker();
        if (server) {
            await new Promise((resolve) => server.close(resolve));
            server = null;
        }
        await prisma.$disconnect();
        console.log("Graceful shutdown complete.");
        if (signal && require.main === module) {
            process.exit(0);
        }
    } catch (err) {
        console.error("Error during graceful shutdown:", err.message);
        if (signal && require.main === module) {
            process.exit(1);
        }
        throw err;
    }
};

if (require.main === module) {
    process.on("SIGINT", () => gracefulShutdown("SIGINT"));
    process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
    startServer();
}

module.exports = {
    startServer,
    gracefulShutdown,
    validateEncryptionKeys,
    getServer: () => server,
};

