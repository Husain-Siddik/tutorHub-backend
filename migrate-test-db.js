const fs = require("fs");
const dotenv = require("dotenv");
const { spawnSync } = require("child_process");

// 1. Read .env using dotenv.parse() in memory
const env = dotenv.parse(fs.readFileSync(".env"));
if (!env.DATABASE_URL) {
    console.error("FATAL: DATABASE_URL is missing in .env");
    process.exit(1);
}

// 2. Derive separate URL changing only pathname to /tutorhub_test
const testUrl = new URL(env.DATABASE_URL);
testUrl.pathname = "/tutorhub_test";

// 3. Validation before execution
const host = testUrl.hostname;
const port = testUrl.port ? parseInt(testUrl.port, 10) : 5432;
const pathname = testUrl.pathname;

if (host !== "localhost" && host !== "127.0.0.1") {
    console.error(`FATAL: Target host must be localhost or 127.0.0.1, got: ${host}`);
    process.exit(1);
}

if (port !== 5432) {
    console.error(`FATAL: Target port must be 5432, got: ${port}`);
    process.exit(1);
}

if (pathname !== "/tutorhub_test") {
    console.error(`FATAL: Target database pathname must be /tutorhub_test, got: ${pathname}`);
    process.exit(1);
}

console.log("============================================================");
console.log(`[STAGE 2] Target verified: host=${host}, port=${port}, database=tutorhub_test`);
console.log("Executing: npx prisma migrate deploy");
console.log("============================================================");

// 4 & 5. Execute only npx prisma migrate deploy with derived DATABASE_URL in child env
const childEnv = {
    ...process.env,
    DATABASE_URL: testUrl.toString()
};

const result = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    env: childEnv,
    stdio: "inherit",
    encoding: "utf-8"
});

if (result.error) {
    console.error("Migration execution failed:", result.error.message);
    process.exit(1);
}

process.exit(result.status !== null ? result.status : 1);
