/**
 * Task 4 Comprehensive Backend Integration & API Readiness Test Suite
 * Target Database: tutorhub_test ONLY
 */
const assert = require("assert");
const crypto = require("crypto");
const http = require("http");

// ============================================================================
// GUARD 1: PRE-CONNECTION ENVIRONMENT URL IDENTITY GUARD
// ============================================================================
const rawDbUrl = process.env.DATABASE_URL;
if (!rawDbUrl) {
    console.error("FATAL ABORT: DATABASE_URL is not set in the environment.");
    process.exit(1);
}

let parsedDbUrl;
try {
    parsedDbUrl = new URL(rawDbUrl);
} catch (e) {
    console.error("FATAL ABORT: Unable to parse DATABASE_URL.");
    process.exit(1);
}

const targetDbName = parsedDbUrl.pathname.replace(/^\//, "");
const targetHost = parsedDbUrl.hostname;
const targetPort = parsedDbUrl.port || "5432";

if (targetDbName !== "tutorhub_test") {
    console.error(`FATAL ABORT: Target database is "${targetDbName}". MUST be strictly "tutorhub_test". Aborting.`);
    process.exit(1);
}

if (targetHost !== "localhost" && targetHost !== "127.0.0.1") {
    console.error(`FATAL ABORT: Database host is "${targetHost}". MUST be strictly "localhost" or "127.0.0.1". Aborting.`);
    process.exit(1);
}

if (String(targetPort) !== "5432") {
    console.error(`FATAL ABORT: Database port is "${targetPort}". MUST be strictly "5432". Aborting.`);
    process.exit(1);
}

// Set required environment variables
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-32-bytes-long!";
process.env.TOKEN_ENCRYPTION_KEY = process.env.TOKEN_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
process.env.NODE_ENV = "test";

const prisma = require("./src/config/db");
const app = require("./src/app");
const jwt = require("jsonwebtoken");
const { decryptRefreshToken } = require("./src/utils/crypto");
const { hashToken, generateRefreshToken } = require("./src/utils/token");

// Tracking arrays for clean teardown
const createdUserIds = [];
const createdSubjectIds = [];
const createdBookingIds = [];

// HTTP server wrapper for testing API endpoints over HTTP
let server;
let baseUrl;

function startHttpServer() {
    return new Promise((resolve) => {
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });
}

function stopHttpServer() {
    return new Promise((resolve) => {
        if (server) {
            server.close(resolve);
        } else {
            resolve();
        }
    });
}

// Helper to make HTTP requests
async function makeRequest(method, endpoint, body = null, token = null) {
    const url = new URL(endpoint, baseUrl);
    const headers = { "Content-Type": "application/json" };
    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await fetch(url.toString(), {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });

    const status = res.status;
    let data;
    try {
        data = await res.json();
    } catch {
        data = null;
    }

    return { status, data };
}

// Helper to calculate a future slot for booking
function getFutureSlot(daysAhead = 2, startHour = 10, durationHours = 1) {
    const now = new Date();
    const futureDate = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + daysAhead,
        startHour,
        0,
        0,
        0
    ));

    const endDate = new Date(Date.UTC(
        futureDate.getUTCFullYear(),
        futureDate.getUTCMonth(),
        futureDate.getUTCDate(),
        startHour + durationHours,
        0,
        0,
        0
    ));

    return { startsAt: futureDate.toISOString(), endsAt: endDate.toISOString() };
}

// Cleanup helper
async function cleanupAllTestRecords() {
    console.log("\nCleaning up test records from tutorhub_test...");
    const errors = [];

    const safeStep = async (name, fn) => {
        try {
            await fn();
        } catch (err) {
            errors.push(`[${name}]: ${err.message}`);
        }
    };

    if (createdBookingIds.length > 0) {
        await safeStep("Delete Notifications", () =>
            prisma.notification.deleteMany({
                where: {
                    OR: [
                        { userId: { in: createdUserIds } },
                        { data: { path: ["bookingId"], string_contains: "" } },
                    ],
                },
            })
        );

        await safeStep("Delete Wallet Transactions", () =>
            prisma.walletTransaction.deleteMany({
                where: {
                    OR: [
                        { bookingId: { in: createdBookingIds } },
                        { createdBy: { in: createdUserIds } },
                    ],
                },
            })
        );

        await safeStep("Delete Reviews", () =>
            prisma.review.deleteMany({
                where: { bookingId: { in: createdBookingIds } },
            })
        );

        await safeStep("Delete Bookings", () =>
            prisma.booking.deleteMany({
                where: { id: { in: createdBookingIds } },
            })
        );
    }

    if (createdUserIds.length > 0) {
        await safeStep("Delete Refresh Tokens", () =>
            prisma.refreshToken.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Notifications for Users", () =>
            prisma.notification.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete User Wallet Transactions", () =>
            prisma.walletTransaction.deleteMany({
                where: { createdBy: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Tutor Availabilities", () =>
            prisma.tutorAvailability.deleteMany({
                where: { tutor: { userId: { in: createdUserIds } } },
            })
        );

        await safeStep("Delete Tutor Subjects", () =>
            prisma.tutorSubject.deleteMany({
                where: { tutor: { userId: { in: createdUserIds } } },
            })
        );

        await safeStep("Delete Subjects", () =>
            prisma.subject.deleteMany({
                where: { id: { in: createdSubjectIds } },
            })
        );

        await safeStep("Delete Wallets", () =>
            prisma.wallet.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Tutor Profiles", () =>
            prisma.tutorProfile.deleteMany({
                where: { userId: { in: createdUserIds } },
            })
        );

        await safeStep("Delete Users", () =>
            prisma.user.deleteMany({
                where: { id: { in: createdUserIds } },
            })
        );
    }

    // Verification
    if (createdUserIds.length > 0) {
        const remainingUsers = await prisma.user.count({
            where: { id: { in: createdUserIds } },
        });
        assert.strictEqual(remainingUsers, 0, "All test users must be deleted");
    }

    if (errors.length > 0) {
        console.error("Cleanup encountered errors:\n" + errors.join("\n"));
        throw new Error("Teardown failed");
    }

    console.log("Teardown verified: All seeded test records cleanly removed.");
}

async function runTests() {
    console.log("=== RUNNING TASK 4 COMPLETE BACKEND INTEGRATION & API READINESS TESTS ON TUTORHUB_TEST ===");

    let passedCount = 0;
    let failedCount = 0;

    function recordPass(testName) {
        console.log(`  [PASS] ${testName}`);
        passedCount++;
    }

    function recordFail(testName, error) {
        console.error(`  [FAIL] ${testName}`);
        console.error("         Error:", error.message);
        failedCount++;
    }

    try {
        await startHttpServer();

        // ====================================================================
        // GUARD 2: POST-CONNECTION LIVE POSTGRESQL ENGINE IDENTITY GUARD
        // ====================================================================
        const dbIdentity = await prisma.$queryRaw`
            SELECT current_database() as db_name, inet_server_port() as port;
        `;

        if (!dbIdentity || dbIdentity.length === 0) {
            throw new Error("FATAL ABORT: Failed to query PostgreSQL database identity.");
        }

        const liveDbName = dbIdentity[0].db_name;
        const livePort = Number(dbIdentity[0].port);

        if (liveDbName !== "tutorhub_test") {
            throw new Error(`FATAL ABORT: Live database name is "${liveDbName}". MUST be "tutorhub_test".`);
        }

        if (livePort !== 5432) {
            throw new Error(`FATAL ABORT: Live PostgreSQL port is ${livePort}. MUST be 5432.`);
        }

        console.log(`Guards Verified: Connected to "${liveDbName}" on port ${livePort}.\n`);

        // Shared variables across test steps
        let studentToken;
        let studentRefreshToken;
        let studentUser;

        let tutorToken;
        let tutorRefreshToken;
        let tutorUser;

        let adminToken;
        let adminUser;

        let createdSubject;

        // ====================================================================
        // 1. Student Registration & 500 Coins
        // ====================================================================
        const studentEmail = `student_${Date.now()}@example.com`;
        const regStudentRes = await makeRequest("POST", "/api/auth/register", {
            name: "Integration Student",
            email: studentEmail,
            password: "StudentPassword123!",
            role: "STUDENT",
        });

        assert.strictEqual(regStudentRes.status, 201);
        assert.strictEqual(regStudentRes.data.success, true);
        assert(regStudentRes.data.data.accessToken, "Must return accessToken");
        assert(regStudentRes.data.data.refreshToken, "Must return refreshToken");
        assert.strictEqual(regStudentRes.data.data.user.role, "STUDENT");

        studentUser = regStudentRes.data.data.user;
        studentToken = regStudentRes.data.data.accessToken;
        studentRefreshToken = regStudentRes.data.data.refreshToken;
        createdUserIds.push(studentUser.id);

        // Check wallet has 500 coins and ledger entry
        const studentWallet = await prisma.wallet.findUnique({
            where: { userId: studentUser.id },
        });
        assert.strictEqual(studentWallet.availableCoins, 500n);
        assert.strictEqual(studentWallet.heldCoins, 0n);

        const studentGrantTxn = await prisma.walletTransaction.findUnique({
            where: { idempotencyKey: `signup_reward_${studentUser.id}` },
        });
        assert(studentGrantTxn !== null);
        assert.strictEqual(studentGrantTxn.availableDelta, 500n);
        recordPass("1. Student registration creates user, 500 signup coins, and returns accessToken + refreshToken");

        // ====================================================================
        // 2. Tutor Registration (Zero Signup Coins)
        // ====================================================================
        const tutorEmail = `tutor_${Date.now()}@example.com`;
        const regTutorRes = await makeRequest("POST", "/api/auth/register", {
            name: "Integration Tutor",
            email: tutorEmail,
            password: "TutorPassword123!",
            role: "TUTOR",
        });

        assert.strictEqual(regTutorRes.status, 201);
        assert(regTutorRes.data.data.accessToken);
        assert(regTutorRes.data.data.refreshToken);
        assert.strictEqual(regTutorRes.data.data.user.role, "TUTOR");

        tutorUser = regTutorRes.data.data.user;
        tutorToken = regTutorRes.data.data.accessToken;
        tutorRefreshToken = regTutorRes.data.data.refreshToken;
        createdUserIds.push(tutorUser.id);

        const tutorWallet = await prisma.wallet.findUnique({
            where: { userId: tutorUser.id },
        });
        assert.strictEqual(tutorWallet.availableCoins, 0n);
        assert.strictEqual(tutorWallet.heldCoins, 0n);

        const tutorGrantTxn = await prisma.walletTransaction.findUnique({
            where: { idempotencyKey: `signup_reward_${tutorUser.id}` },
        });
        assert.strictEqual(tutorGrantTxn, null, "Tutor must NOT receive signup reward");
        recordPass("2. Tutor registration creates user with 0 coins and NO signup grant");

        // ====================================================================
        // 3. User Login & Token Verification
        // ====================================================================
        const loginRes = await makeRequest("POST", "/api/auth/login", {
            email: studentEmail,
            password: "StudentPassword123!",
        });

        assert.strictEqual(loginRes.status, 200);
        assert(loginRes.data.data.accessToken);
        assert(loginRes.data.data.refreshToken);

        // Invalid credentials rejection
        const badLoginRes = await makeRequest("POST", "/api/auth/login", {
            email: studentEmail,
            password: "WrongPassword999!",
        });
        assert.strictEqual(badLoginRes.status, 401);
        recordPass("3. User login returns new accessToken + refreshToken, rejects invalid password with 401");

        // ====================================================================
        // 4. Current User Profile (/api/auth/me and /api/users/me)
        // ====================================================================
        const authMeRes = await makeRequest("GET", "/api/auth/me", null, studentToken);
        assert.strictEqual(authMeRes.status, 200);
        assert.strictEqual(authMeRes.data.data.email, studentEmail);
        assert.strictEqual(authMeRes.data.data.wallet.availableCoins, "500");

        const userMeRes = await makeRequest("GET", "/api/users/me", null, studentToken);
        assert.strictEqual(userMeRes.status, 200);
        assert.strictEqual(userMeRes.data.data.wallet.availableCoins, "500");

        // Unauthenticated access rejected
        const unauthRes = await makeRequest("GET", "/api/auth/me");
        assert.strictEqual(unauthRes.status, 401);
        recordPass("4. Current user endpoints (/api/auth/me and /api/users/me) return full profile with formatted wallet");

        // ====================================================================
        // 5. Sequential Refresh Token Rotation & DB State Inspection
        // ====================================================================
        const t1Raw = studentRefreshToken;
        const rotateRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: t1Raw,
        });

        assert.strictEqual(rotateRes.status, 200);
        assert(rotateRes.data.data.accessToken, "Must return new accessToken");
        assert(rotateRes.data.data.refreshToken, "Must return new rotated refreshToken");
        assert.notStrictEqual(rotateRes.data.data.refreshToken, t1Raw, "Rotated token must differ");

        const rotatedAccessToken = rotateRes.data.data.accessToken;
        const t2Raw = rotateRes.data.data.refreshToken;

        // Verify the newly rotated access token is immediately usable
        const checkNewTokenRes = await makeRequest("GET", "/api/auth/me", null, rotatedAccessToken);
        assert.strictEqual(checkNewTokenRes.status, 200);

        // Inspect database record for T1
        const t1Hash = hashToken(t1Raw);
        const t2Hash = hashToken(t2Raw);
        const t1Record = await prisma.refreshToken.findUnique({
            where: { tokenHash: t1Hash },
        });
        assert(t1Record !== null, "T1 record must exist in DB");
        assert.strictEqual(t1Record.isRevoked, true, "T1 must be marked revoked");
        assert(t1Record.consumedAt !== null, "T1 must have consumedAt timestamp");
        assert.strictEqual(t1Record.successorHash, t2Hash, "T1 successorHash must match T2 tokenHash");
        assert(t1Record.encryptedSuccessor !== null, "T1 must store encrypted successor");
        assert(
            /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(t1Record.encryptedSuccessor),
            "encryptedSuccessor must follow v1:iv:tag:ciphertext AEAD format"
        );
        // Verify decrypted successor matches T2 plaintext
        const decryptedT2 = decryptRefreshToken(t1Record.encryptedSuccessor);
        assert.strictEqual(decryptedT2, t2Raw, "Decrypted successor must equal raw T2");

        // Verify raw T2 does not exist anywhere in DB in plaintext
        const rawTokenLeaks = await prisma.refreshToken.findMany({
            where: {
                OR: [
                    { encryptedSuccessor: t2Raw },
                    { tokenHash: t2Raw },
                ],
            },
        });
        assert.strictEqual(rawTokenLeaks.length, 0, "Plaintext token must never be stored");
        recordPass("5. Sequential refresh token rotation consumes old token, stores AEAD encrypted successor, and issues valid pair");

        // ====================================================================
        // 5b. Safe Legitimate Retry Recovery (Duplicate In-Flight Request)
        // ====================================================================
        // Simulate a network retry where client sends T1 again while T2 is still unconsumed
        const retryRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: t1Raw,
        });

        assert.strictEqual(retryRes.status, 200, "In-flight retry within grace period must succeed with 200");
        assert.strictEqual(
            retryRes.data.data.refreshToken,
            t2Raw,
            "In-flight retry must safely recover the exact same successor token T2 without creating a new branch"
        );

        // Verify DB still only has exactly 2 tokens in this family (T1 and T2)
        const familyTokensCount = await prisma.refreshToken.count({
            where: { family: t1Record.family },
        });
        assert.strictEqual(familyTokensCount, 2, "Duplicate in-flight request must not create additional tokens in DB");
        recordPass("5b. Legitimate retry within grace window safely recovers existing successor without revoking session");

        // ====================================================================
        // 5c. Concurrent Rotation Race Condition (10 Simultaneous Requests)
        // ====================================================================
        // Create an independent session for concurrent testing
        const concLoginRes = await makeRequest("POST", "/api/auth/login", {
            email: studentEmail,
            password: "StudentPassword123!",
        });
        assert.strictEqual(concLoginRes.status, 200);
        const concT1 = concLoginRes.data.data.refreshToken;
        const concT1Record = await prisma.refreshToken.findUnique({
            where: { tokenHash: hashToken(concT1) },
        });

        // Fire 10 concurrent rotation requests simultaneously using Promise.all
        const concurrentResponses = await Promise.all(
            Array.from({ length: 10 }).map(() =>
                makeRequest("POST", "/api/auth/refresh-token", { refreshToken: concT1 })
            )
        );

        // All 10 requests must return 200
        concurrentResponses.forEach((res, idx) => {
            assert.strictEqual(res.status, 200, `Concurrent request #${idx + 1} must return HTTP 200`);
            assert(res.data.data.accessToken, `Concurrent request #${idx + 1} must have accessToken`);
            assert(res.data.data.refreshToken, `Concurrent request #${idx + 1} must have refreshToken`);
        });

        // All 10 requests must receive the EXACT SAME successor token
        const expectedSuccessorToken = concurrentResponses[0].data.data.refreshToken;
        concurrentResponses.forEach((res, idx) => {
            assert.strictEqual(
                res.data.data.refreshToken,
                expectedSuccessorToken,
                `Concurrent request #${idx + 1} must receive identical successor token`
            );
        });

        // Database check: verify exactly 1 new successor token was created in DB for this family
        const concFamilyTokens = await prisma.refreshToken.findMany({
            where: { family: concT1Record.family },
        });
        assert.strictEqual(
            concFamilyTokens.length,
            2,
            "Concurrent rotation race must yield exactly 2 tokens in family (1 consumed ancestor + 1 active successor)"
        );
        const activeTokensInConcFamily = concFamilyTokens.filter((t) => !t.isRevoked);
        assert.strictEqual(activeTokensInConcFamily.length, 1, "There must be exactly ONE active successor token");
        assert.strictEqual(
            activeTokensInConcFamily[0].tokenHash,
            hashToken(expectedSuccessorToken),
            "Active token in DB must match returned successor token hash"
        );
        recordPass("5c. Concurrent rotation race condition: 10 parallel requests atomic serialization yields identical successor and exactly 1 DB successor");

        // Rotate the successor token once to advance the session
        const concRotateT2Res = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: expectedSuccessorToken,
        });
        assert.strictEqual(concRotateT2Res.status, 200, "Successor token from concurrent race must be usable for next rotation");
        const concT3 = concRotateT2Res.data.data.refreshToken;

        // ====================================================================
        // 6. Token Replay Protection & Family Revocation
        // ====================================================================
        // Now replay the original concT1 AGAIN after its successor concT2 was already consumed!
        const concReplayRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: concT1,
        });

        // Must reject with HTTP 403 (Replay detected)
        assert.strictEqual(concReplayRes.status, 403, "Replay of consumed token after successor consumption must return 403");
        assert(
            concReplayRes.data.message.includes("reuse detected"),
            "Error message must specify token reuse detection"
        );

        // Entire family revocation: attempting to use concT3 (the active session in that family) must fail!
        const concT3RevokedRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: concT3,
        });
        assert.strictEqual(concT3RevokedRes.status, 403, "All active sessions in compromised family must be terminated (403)");
        recordPass("6. Token replay attack detected: consumed token reuse triggers immediate revocation of entire family");

        // ====================================================================
        // 6b. Replay Isolation Across Distinct Token Families
        // ====================================================================
        // Verify that revoking concT1's family did NOT revoke t2Raw's family!
        // Advance t2Raw to t3Raw
        const t2RotateRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: t2Raw,
        });
        assert.strictEqual(t2RotateRes.status, 200, "Unrelated family must remain valid and operational");
        const t3Raw = t2RotateRes.data.data.refreshToken;
        recordPass("6b. Replay isolation: family revocation does not affect independent token families of the same user");

        // ====================================================================
        // 6c. Invalid, Expired, Malformed, and Inactive User Refresh Protection
        // ====================================================================
        // Malformed token
        const malformedRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: "not-a-valid-jwt-token",
        });
        assert.strictEqual(malformedRes.status, 401, "Malformed token must return 401");

        // Non-existent/unrecorded token
        const fakeUser = { id: crypto.randomUUID(), role: "STUDENT" };
        const unrecordedToken = generateRefreshToken(fakeUser).token;
        const unrecordedRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: unrecordedToken,
        });
        assert.strictEqual(unrecordedRes.status, 401, "Unrecorded token must return 401");

        // Expired token: create directly in DB with past expiresAt
        const expiredTokenData = generateRefreshToken(studentUser);
        await prisma.refreshToken.create({
            data: {
                userId: studentUser.id,
                tokenHash: expiredTokenData.tokenHash,
                family: expiredTokenData.family,
                expiresAt: new Date(Date.now() - 60000), // 1 minute in the past
            },
        });
        const expiredRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: expiredTokenData.token,
        });
        assert.strictEqual(expiredRes.status, 401, "Expired token must return 401");

        // Inactive user rejection
        await prisma.user.update({
            where: { id: studentUser.id },
            data: { isActive: false },
        });
        const inactiveRefreshRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: t3Raw,
        });
        assert.strictEqual(inactiveRefreshRes.status, 403, "Inactive user must be rejected with 403");
        // Restore user active status
        await prisma.user.update({
            where: { id: studentUser.id },
            data: { isActive: true },
        });
        recordPass("6c. Rejection of malformed, unrecorded, expired tokens, and inactive user accounts");

        // ====================================================================
        // 7. Logout & Session Isolation
        // ====================================================================
        // Create two distinct sessions for student
        const loginSess1 = await makeRequest("POST", "/api/auth/login", {
            email: studentEmail,
            password: "StudentPassword123!",
        });
        const loginSess2 = await makeRequest("POST", "/api/auth/login", {
            email: studentEmail,
            password: "StudentPassword123!",
        });
        const sess1Token = loginSess1.data.data.refreshToken;
        const sess2Token = loginSess2.data.data.refreshToken;

        // Logout session 1
        const logoutSess1Res = await makeRequest("POST", "/api/auth/logout", {
            refreshToken: sess1Token,
        });
        assert.strictEqual(logoutSess1Res.status, 200);

        // Refreshing session 1 must fail
        const sess1RefreshRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: sess1Token,
        });
        assert.strictEqual(sess1RefreshRes.status, 403, "Logged-out session must not refresh");

        // Refreshing session 2 must SUCCEED (logout isolation)
        const sess2RefreshRes = await makeRequest("POST", "/api/auth/refresh-token", {
            refreshToken: sess2Token,
        });
        assert.strictEqual(sess2RefreshRes.status, 200, "Session 2 must remain unaffected by Session 1 logout");
        studentToken = sess2RefreshRes.data.data.accessToken;
        recordPass("7. Logout cleanly terminates target session while preserving distinct sessions (Session Isolation)");

        // ====================================================================
        // 8. Role-Based Authorization
        // ====================================================================
        // Student attempting tutor route: 403
        const studentOnTutorRoute = await makeRequest(
            "POST",
            "/api/tutors/profile",
            { bio: "Should be forbidden", hourlyRateCoins: 100 },
            studentToken
        );
        assert.strictEqual(studentOnTutorRoute.status, 403);

        // Tutor attempting student booking creation: 403
        const tutorOnStudentRoute = await makeRequest(
            "POST",
            "/api/bookings",
            {
                tutorId: tutorUser.id,
                subjectId: crypto.randomUUID(),
                ...getFutureSlot(),
            },
            tutorToken
        );
        assert.strictEqual(tutorOnStudentRoute.status, 403);
        recordPass("8. Role-based authorization strictly isolates student and tutor restricted endpoints (HTTP 403)");

        // ====================================================================
        // 9. Tutor Profile, Subjects, and Availabilities Management
        // ====================================================================
        // Tutor creates profile
        const createProfRes = await makeRequest(
            "POST",
            "/api/tutors/profile",
            {
                bio: "Experienced university computer science tutor with 5 years experience.",
                hourlyRateCoins: 120,
            },
            tutorToken
        );
        assert.strictEqual(createProfRes.status, 201);
        assert.strictEqual(createProfRes.data.data.hourlyRateCoins, 120);

        // Create a subject in database for testing
        createdSubject = await prisma.subject.create({
            data: {
                name: `Math_${crypto.randomUUID().slice(0, 8)}`,
                description: "Advanced Mathematics",
            },
        });
        createdSubjectIds.push(createdSubject.id);

        // Tutor adds subject
        const addSubRes = await makeRequest(
            "POST",
            "/api/tutors/subjects",
            { subjectId: createdSubject.id },
            tutorToken
        );
        assert.strictEqual(addSubRes.status, 201);

        // Tutor retrieves own subjects
        const getSubsRes = await makeRequest("GET", "/api/tutors/subjects", null, tutorToken);
        assert.strictEqual(getSubsRes.status, 200);
        assert(getSubsRes.data.data.some((s) => s.id === createdSubject.id));

        // Tutor adds 7-day availability slots
        let createdAvailId;
        for (let day = 0; day <= 6; day++) {
            const availRes = await makeRequest(
                "POST",
                "/api/tutors/availability",
                {
                    dayOfWeek: day,
                    startTime: "08:00",
                    endTime: "22:00",
                    timezone: "UTC",
                },
                tutorToken
            );
            assert.strictEqual(availRes.status, 201);
            if (day === 0) createdAvailId = availRes.data.data.id;
        }

        // Test availability overlap detection (same day/time: returns 409)
        const overlapAvailRes = await makeRequest(
            "POST",
            "/api/tutors/availability",
            {
                dayOfWeek: 0,
                startTime: "09:00",
                endTime: "11:00",
                timezone: "UTC",
            },
            tutorToken
        );
        assert.strictEqual(overlapAvailRes.status, 409);
        recordPass("9. Tutor profile, subjects, and availability slots created with overlap prevention");

        // ====================================================================
        // 10. Public Tutor Search & Rate Filtering
        // ====================================================================
        const tutorListRes = await makeRequest(
            "GET",
            `/api/tutors?minRate=100&maxRate=150&subjectId=${createdSubject.id}`
        );
        assert.strictEqual(tutorListRes.status, 200);
        assert(Array.isArray(tutorListRes.data.data));
        assert(tutorListRes.data.data.some((t) => t.user.id === tutorUser.id));
        recordPass("10. Public tutor search, subject filter, and hourly rate range filtering work accurately");

        // ====================================================================
        // 11. Booking Creation & Acceptance with Zoom Meeting URL
        // ====================================================================
        const futureSlot = getFutureSlot(3, 11, 1); // 3 days ahead, 11:00 to 12:00 UTC
        const createBookingRes = await makeRequest(
            "POST",
            "/api/bookings",
            {
                tutorId: tutorUser.id,
                subjectId: createdSubject.id,
                startsAt: futureSlot.startsAt,
                endsAt: futureSlot.endsAt,
            },
            studentToken
        );

        assert.strictEqual(createBookingRes.status, 201);
        const bookedItem = createBookingRes.data.data;
        assert.strictEqual(bookedItem.status, "PENDING");
        createdBookingIds.push(bookedItem.id);

        // Student coins held: 500 - 120 = 380 available, 120 held
        const walletAfterHold = await prisma.wallet.findUnique({ where: { userId: studentUser.id } });
        assert.strictEqual(walletAfterHold.availableCoins, 380n);
        assert.strictEqual(walletAfterHold.heldCoins, 120n);

        // Tutor accepts booking WITH Zoom meeting link
        const zoomUrl = "https://zoom.us/j/9876543210?pwd=testmeetingsecret";
        const acceptBookingRes = await makeRequest(
            "PATCH",
            `/api/bookings/${bookedItem.id}/accept`,
            { meetingUrl: zoomUrl },
            tutorToken
        );

        assert.strictEqual(acceptBookingRes.status, 200);
        assert.strictEqual(acceptBookingRes.data.data.status, "ACCEPTED");

        // Verify meetingUrl persisted in database
        const acceptedInDb = await prisma.booking.findUnique({ where: { id: bookedItem.id } });
        assert.strictEqual(acceptedInDb.meetingUrl, zoomUrl);

        // Verify student notification received meeting link
        const studentNotifs = await prisma.notification.findMany({
            where: { userId: studentUser.id, type: "BOOKING_ACCEPTED" },
        });
        assert(studentNotifs.length > 0);
        assert(studentNotifs[0].body.includes(zoomUrl));
        recordPass("11. Booking accepted by tutor with Zoom meetingUrl; persists to DB and notifies student");

        // ====================================================================
        // 12. Notification Management Endpoints
        // ====================================================================
        // Get student notifications
        const notifsRes = await makeRequest("GET", "/api/notifications", null, studentToken);
        assert.strictEqual(notifsRes.status, 200);
        assert(notifsRes.data.data.length > 0);

        // Get unread count
        const unreadCountRes = await makeRequest("GET", "/api/notifications/unread-count", null, studentToken);
        assert.strictEqual(unreadCountRes.status, 200);
        assert(unreadCountRes.data.data.unreadCount > 0);

        // Mark single notification read
        const targetNotifId = notifsRes.data.data[0].id;
        const markSingleRes = await makeRequest("PATCH", `/api/notifications/${targetNotifId}/read`, null, studentToken);
        assert.strictEqual(markSingleRes.status, 200);

        // Mark all read
        const markAllRes = await makeRequest("PATCH", "/api/notifications/read-all", null, studentToken);
        assert.strictEqual(markAllRes.status, 200);

        // Verify unread count is now 0
        const postMarkUnread = await makeRequest("GET", "/api/notifications/unread-count", null, studentToken);
        assert.strictEqual(postMarkUnread.data.data.unreadCount, 0);
        recordPass("12. Notification management (list, unread-count, mark-read, mark-all-read) works flawlessly");

        // ====================================================================
        // 13. Admin Dashboard & User Management
        // ====================================================================
        // Create an admin user for testing
        const adminId = crypto.randomUUID();
        const adminUserRecord = await prisma.user.create({
            data: {
                id: adminId,
                name: "System Admin",
                email: `admin_${Date.now()}@example.com`,
                password: "AdminPassword123!",
                role: "ADMIN",
                isActive: true,
                wallet: { create: { availableCoins: 0n, heldCoins: 0n } },
            },
        });
        createdUserIds.push(adminId);
        adminToken = jwt.sign(
            { sub: adminId, role: "ADMIN" },
            process.env.JWT_SECRET,
            { expiresIn: "1h" }
        );

        // Admin stats
        const statsRes = await makeRequest("GET", "/api/admin/dashboard/stats", null, adminToken);
        assert.strictEqual(statsRes.status, 200);
        assert.strictEqual(statsRes.data.success, true);
        assert(statsRes.data.data.users.total >= 3);

        // Admin lists users
        const adminUsersRes = await makeRequest("GET", "/api/admin/users", null, adminToken);
        assert.strictEqual(adminUsersRes.status, 200);
        assert(adminUsersRes.data.data.length >= 3);

        // Admin inspects single user
        const adminSingleUserRes = await makeRequest("GET", `/api/admin/users/${studentUser.id}`, null, adminToken);
        assert.strictEqual(adminSingleUserRes.status, 200);
        assert.strictEqual(adminSingleUserRes.data.data.id, studentUser.id);
        recordPass("13. Admin endpoints (dashboard/stats, users list, single user details) validated");

        // ====================================================================
        // 14. Wallet API & Financial Invariant Check
        // ====================================================================
        const myWalletRes = await makeRequest("GET", "/api/wallet/me", null, studentToken);
        assert.strictEqual(myWalletRes.status, 200);
        assert.strictEqual(myWalletRes.data.data.availableCoins, "380");
        assert.strictEqual(myWalletRes.data.data.heldCoins, "120");
        assert.strictEqual(myWalletRes.data.data.totalCoins, "500");

        const myTxnsRes = await makeRequest("GET", "/api/wallet/me/transactions", null, studentToken);
        assert.strictEqual(myTxnsRes.status, 200);
        assert(myTxnsRes.data.data.length >= 2); // SIGNUP_GRANT and BOOKING_HOLD

        // Invariant check on all created wallets
        const allWallets = await prisma.wallet.findMany({
            where: { userId: { in: createdUserIds } },
        });
        for (const w of allWallets) {
            assert(w.availableCoins >= 0n);
            assert(w.heldCoins >= 0n);
        }
        recordPass("14. Wallet balance retrieval, ledger transactions, and mathematical invariants verified");

    } catch (error) {
        recordFail("Unhandled Exception in Integration Tests", error);
    } finally {
        await stopHttpServer();
        try {
            await cleanupAllTestRecords();
        } catch (cleanupErr) {
            console.error("CRITICAL: Teardown cleanup failed:", cleanupErr.message);
            failedCount++;
        }
        await prisma.$disconnect();
    }

    console.log("\n=======================================================");
    console.log(`TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED (TOTAL: ${passedCount + failedCount})`);
    console.log("=======================================================\n");

    if (failedCount > 0) {
        process.exit(1);
    }
}

runTests();
