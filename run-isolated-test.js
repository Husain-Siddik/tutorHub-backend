/**
 * Safe In-Memory Test Runner
 * Derives tutorhub_test URL from .env in memory and launches test.
 */
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const { spawnSync } = require("child_process");

// Approved repository-local test scripts allowlist
const ALLOWED_TEST_SCRIPTS = new Set([
    "test-oauth-concurrency.js",
    "test-task1-booking-user.js",
    "test-task2-wallet-economy.js",
    "test-google-account-live-concurrency.js",
    "test-task3-booking-lifecycle.js",
    "test-task4-backend-integration.js",
    "test-task4-crypto-security.js",
    "test-task4-startup-validation.js",
    "test-task4-logout-concurrency.js",
    "test-task4-meeting-url-validation.js",
]);

// 1. Read existing development .env safely in memory
const envConfig = dotenv.parse(fs.readFileSync(".env"));

if (!envConfig.DATABASE_URL) {
    console.error("FATAL: DATABASE_URL is missing in .env");
    process.exit(1);
}

// 2. Clone development URL and safely target tutorhub_test with proper encoding
const testDbUrl = new URL(envConfig.DATABASE_URL);
testDbUrl.pathname = "/tutorhub_test";

// Enforce UTC session timezone to match @prisma/adapter-pg UTC timestamp serialization
testDbUrl.searchParams.set("options", "-c timezone=utc");

// Validate database identity before launch
const host = testDbUrl.hostname;
const port = testDbUrl.port ? parseInt(testDbUrl.port, 10) : 5432;
const pathname = testDbUrl.pathname;

if (host !== "localhost" && host !== "127.0.0.1") {
    console.error(`FATAL: Invalid host ${host}`);
    process.exit(1);
}
if (port !== 5432) {
    console.error(`FATAL: Invalid port ${port}`);
    process.exit(1);
}
if (pathname !== "/tutorhub_test") {
    console.error(`FATAL: Invalid db ${pathname}`);
    process.exit(1);
}

// 3. Strict allowlist validation of requested test script
const rawArg = process.argv[2];
const requestedFile = rawArg !== undefined && rawArg !== null && rawArg !== ""
    ? String(rawArg).trim()
    : "test-oauth-concurrency.js";

// Reject path traversal, directory separators, and absolute paths
if (
    requestedFile.includes("/") ||
    requestedFile.includes("\\") ||
    requestedFile.includes("..") ||
    path.isAbsolute(requestedFile)
) {
    console.error(`FATAL: Directory traversal or path separators rejected: "${requestedFile}"`);
    process.exit(1);
}

// Enforce allowlist membership
if (!ALLOWED_TEST_SCRIPTS.has(requestedFile)) {
    console.error(
        `FATAL: Script "${requestedFile}" is not in the approved test allowlist: [${Array.from(ALLOWED_TEST_SCRIPTS).join(", ")}]`
    );
    process.exit(1);
}

// Resolve against repository root and verify boundary
const repoRoot = __dirname;
const resolvedPath = path.resolve(repoRoot, requestedFile);

if (!resolvedPath.startsWith(repoRoot + path.sep)) {
    console.error(`FATAL: Resolved path "${resolvedPath}" escapes repository root "${repoRoot}"`);
    process.exit(1);
}

// Verify existence and regular file status
try {
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile()) {
        console.error(`FATAL: Target test script is not a regular file: "${resolvedPath}"`);
        process.exit(1);
    }
} catch (err) {
    console.error(`FATAL: Target test script does not exist: "${resolvedPath}"`);
    process.exit(1);
}

// 4. Launch isolated test process with in-memory DATABASE_URL override
const child = spawnSync("node", [resolvedPath], {
    stdio: "inherit",
    env: {
        ...process.env,
        DATABASE_URL: testDbUrl.toString(),
        NODE_ENV: "test",
    },
});

process.exit(child.status !== null ? child.status : 1);
