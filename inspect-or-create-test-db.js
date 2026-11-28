/**
 * Step 1: Pre-Execution Inspection & Creation Gate
 * Strictly staged: evaluates environment safely and stops for human review.
 */
const fs = require("fs");
const dotenv = require("dotenv");
const { Client } = require("pg");

// Parse .env strictly in memory; credentials never logged, printed, or saved to disk
const env = dotenv.parse(fs.readFileSync(".env"));
if (!env.DATABASE_URL) {
    console.error("FATAL: DATABASE_URL is missing in .env");
    process.exit(1);
}

// Target the default /postgres administrative database in memory
const adminUrl = new URL(env.DATABASE_URL);
adminUrl.pathname = "/postgres";
const adminClient = new Client({ connectionString: adminUrl.toString() });

async function inspectOrCreate() {
    let databaseExists = false;

    // ========================================================================
    // ADMIN CLIENT LIFECYCLE: Guaranteed disconnection via try/finally
    // Failures in adminClient.end() propagate and prevent Stage 1 completion
    // ========================================================================
    await adminClient.connect();
    try {
        const existsRes = await adminClient.query(
            "SELECT 1 FROM pg_database WHERE datname = 'tutorhub_test';"
        );
        databaseExists = existsRes.rows.length > 0;

        if (!databaseExists) {
            // Case 1: Database does NOT exist -> Create fresh empty test database
            await adminClient.query("CREATE DATABASE tutorhub_test;");
        }
    } finally {
        // Direct await without try/catch: errors propagate to top-level catch
        await adminClient.end();
    }

    // ========================================================================
    // POST-ADMIN BRANCHING & INSPECTION LIFECYCLE
    // ========================================================================
    if (!databaseExists) {
        console.log("============================================================");
        console.log("[STAGE 1 RESULT] Database did not exist.");
        console.log("[ACTION] Successfully created NEW, EMPTY database: tutorhub_test");
        console.log("[STOP] Awaiting human review before proceeding to Step 2.");
        console.log("============================================================");
        process.exit(0);
    } else {
        console.log("============================================================");
        console.log("[STAGE 1 RESULT] Pre-existing database DETECTED: tutorhub_test");
        console.log("[SAFETY STOP] Performing strict read-only inspection...");
        console.log("No modifications, resets, drops, or migrations will occur.");
        console.log("============================================================");

        // Separate, read-only inspection client targeting tutorhub_test
        const inspectUrl = new URL(env.DATABASE_URL);
        inspectUrl.pathname = "/tutorhub_test";
        const inspectClient = new Client({ connectionString: inspectUrl.toString() });

        await inspectClient.connect();
        try {
            // Enforce PostgreSQL engine-level read-only mode
            await inspectClient.query("BEGIN READ ONLY;");
            try {
                // 1. Identity Verification
                const identityRes = await inspectClient.query(
                    "SELECT current_database() as db_name, inet_server_port() as port;"
                );
                console.log(`- Verified Database Identity: "${identityRes.rows[0].db_name}" (Port: ${identityRes.rows[0].port})`);

                // 2. Existing Public Tables
                const tablesRes = await inspectClient.query(
                    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;"
                );
                const tables = tablesRes.rows.map((r) => r.tablename);
                console.log(`- Existing Public Tables (${tables.length}): ${tables.join(", ") || "(none)"}`);

                // 3. Existing Migration History
                if (tables.includes("_prisma_migrations")) {
                    const migrationsRes = await inspectClient.query(
                        "SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at ASC;"
                    );
                    console.log("- Recorded Prisma Migrations:");
                    migrationsRes.rows.forEach((m) => {
                        console.log(`  * ${m.migration_name} (Applied: ${m.finished_at})`);
                    });
                } else {
                    console.log("- Recorded Prisma Migrations: None (_prisma_migrations table not found)");
                }
            } finally {
                // Guaranteed transaction rollback
                await inspectClient.query("ROLLBACK;");
            }
        } finally {
            // Direct await without try/catch: errors propagate to top-level catch
            await inspectClient.end();
        }

        console.log("============================================================");
        console.log("[STAGE 1 COMPLETE - MANDATORY PAUSE]");
        console.log("Explicit human review is required.");
        console.log("Do NOT run Step 2 until confirming 'tutorhub_test' is disposable.");
        console.log("============================================================");
        process.exit(0);
    }
}

inspectOrCreate().catch((err) => {
    console.error("FATAL: Failed during Step 1 inspection/creation:", err.message);
    process.exit(1);
});
