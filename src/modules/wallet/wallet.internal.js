/**
 * Internal Wallet Accounting Layer for Booking–Wallet Integration
 *
 * PRECONDITIONS & CONCURRENCY CONTRACT:
 * 1. Transaction Scope:
 *    These helper functions NEVER open their own `$transaction`.
 *    They MUST be called with an active Prisma transaction client (`tx`).
 *
 * 2. Deterministic Lock Ordering:
 *    The caller MUST open the database transaction and acquire Level 1 parent
 *    `User` row locks in ascending alphabetical UUID order (ORDER BY id ASC FOR UPDATE)
 *    prior to invoking these functions to prevent deadlocks across concurrent workflows.
 *
 * 3. Balance Invariants & Negative Balance Protection:
 *    Balance mutations use atomic conditional updates (`updateMany` with balance
 *    predicates `gte: coins`) to prevent negative `availableCoins` or `heldCoins`.
 *    The affected row count is strictly verified before proceeding.
 *
 * 4. Idempotency & Rollback:
 *    Unique `idempotencyKey` constraints on `wallet_transactions` ensure duplicate
 *    operations cannot be recorded. Prisma errors (e.g. P2002 unique constraint
 *    violations) are never caught or suppressed; they propagate directly so the
 *    caller's encompassing transaction rolls back cleanly.
 *
 * 5. Arithmetic Safety:
 *    Coin arithmetic uses native BigInt. No JavaScript Number conversion is permitted
 *    for financial calculations, preventing precision loss.
 */

/**
 * Safely parse and validate an amount into a positive BigInt.
 * Throws application error with statusCode 400 if invalid or non-positive.
 */
const toPositiveBigInt = (amount) => {
    if (amount === null || amount === undefined || amount === "") {
        const error = new Error("Coin amount must be specified");
        error.statusCode = 400;
        throw error;
    }

    let coins;
    try {
        coins = BigInt(amount);
    } catch {
        const error = new Error("Invalid coin amount");
        error.statusCode = 400;
        throw error;
    }

    if (coins <= 0n) {
        const error = new Error("Coin amount must be greater than zero");
        error.statusCode = 400;
        throw error;
    }

    return coins;
};

/**
 * 1. holdBookingCoins(tx, data)
 *
 * Places coins on hold in student's wallet when a booking request is created.
 *
 * @param {object} tx - Prisma transaction client
 * @param {object} data
 * @param {string} data.studentId - Student user ID
 * @param {string} data.bookingId - Booking record ID
 * @param {BigInt|number|string} data.totalCoins - Total coins snapshot for the booking
 * @param {string} [data.createdBy] - User ID initiating the hold (defaults to studentId)
 * @param {string} [data.note] - Optional ledger note
 * @returns {Promise<{ walletId: string, transaction: object }>}
 */
const holdBookingCoins = async (tx, data) => {
    const { studentId, bookingId, totalCoins, createdBy, note } = data || {};

    if (!studentId) {
        const error = new Error("Student ID is required");
        error.statusCode = 400;
        throw error;
    }

    if (!bookingId) {
        const error = new Error("Booking ID is required");
        error.statusCode = 400;
        throw error;
    }

    const coins = toPositiveBigInt(totalCoins);

    // Find the student's wallet
    const wallet = await tx.wallet.findUnique({
        where: { userId: studentId },
        select: {
            id: true,
            availableCoins: true,
            heldCoins: true,
        },
    });

    if (!wallet) {
        const error = new Error("Student wallet not found");
        error.statusCode = 404;
        throw error;
    }

    // Atomically move coins from available to held only if availableCoins >= coins
    const updateResult = await tx.wallet.updateMany({
        where: {
            id: wallet.id,
            availableCoins: { gte: coins },
        },
        data: {
            availableCoins: { decrement: coins },
            heldCoins: { increment: coins },
        },
    });

    if (updateResult.count === 0) {
        const error = new Error("Insufficient coin balance to book this session");
        error.statusCode = 400;
        throw error;
    }

    // Record the ledger transaction
    const transaction = await tx.walletTransaction.create({
        data: {
            walletId: wallet.id,
            bookingId,
            type: "BOOKING_HOLD",
            availableDelta: -coins,
            heldDelta: coins,
            idempotencyKey: `booking_hold_${bookingId}`,
            createdBy: createdBy || studentId,
            note: note || null,
        },
    });

    return {
        walletId: wallet.id,
        transaction,
    };
};

/**
 * 2. releaseBookingCoins(tx, data)
 *
 * Releases held coins back to student's available balance upon booking rejection or cancellation.
 *
 * @param {object} tx - Prisma transaction client
 * @param {object} data
 * @param {string} data.studentId - Student user ID
 * @param {string} data.bookingId - Booking record ID
 * @param {BigInt|number|string} data.totalCoins - Total coins snapshot for the booking
 * @param {string} [data.createdBy] - User ID initiating the release (student, tutor, or admin)
 * @param {string} [data.note] - Optional ledger note
 * @returns {Promise<{ walletId: string, transaction: object }>}
 */
const releaseBookingCoins = async (tx, data) => {
    const { studentId, bookingId, totalCoins, createdBy, note } = data || {};

    if (!studentId) {
        const error = new Error("Student ID is required");
        error.statusCode = 400;
        throw error;
    }

    if (!bookingId) {
        const error = new Error("Booking ID is required");
        error.statusCode = 400;
        throw error;
    }

    const coins = toPositiveBigInt(totalCoins);

    // Find the student's wallet
    const wallet = await tx.wallet.findUnique({
        where: { userId: studentId },
        select: {
            id: true,
            availableCoins: true,
            heldCoins: true,
        },
    });

    if (!wallet) {
        const error = new Error("Student wallet not found");
        error.statusCode = 404;
        throw error;
    }

    // Atomically release coins from held back to available only if heldCoins >= coins
    const updateResult = await tx.wallet.updateMany({
        where: {
            id: wallet.id,
            heldCoins: { gte: coins },
        },
        data: {
            availableCoins: { increment: coins },
            heldCoins: { decrement: coins },
        },
    });

    if (updateResult.count === 0) {
        const error = new Error(
            "Cannot release coins: held balance is insufficient or already released"
        );
        error.statusCode = 409;
        throw error;
    }

    // Record the ledger transaction
    const transaction = await tx.walletTransaction.create({
        data: {
            walletId: wallet.id,
            bookingId,
            type: "BOOKING_RELEASE",
            availableDelta: coins,
            heldDelta: -coins,
            idempotencyKey: `booking_release_${bookingId}`,
            createdBy: createdBy || null,
            note: note || null,
        },
    });

    return {
        walletId: wallet.id,
        transaction,
    };
};

/**
 * 3. captureAndDistributeBookingCoins(tx, data)
 *
 * Captures held coins from student's wallet and credits tutor's available balance
 * upon successful session completion.
 *
 * @param {object} tx - Prisma transaction client
 * @param {object} data
 * @param {string} data.studentId - Student user ID
 * @param {string} data.tutorId - Tutor user ID
 * @param {string} data.bookingId - Booking record ID
 * @param {BigInt|number|string} data.totalCoins - Total coins snapshot for the booking
 * @param {string} data.completedBy - User ID completing the booking (tutor or admin)
 * @param {string} [data.note] - Optional ledger note
 * @returns {Promise<{ captureTransaction: object, earningTransaction: object }>}
 */
const captureAndDistributeBookingCoins = async (tx, data) => {
    const { studentId, tutorId, bookingId, totalCoins, completedBy, note } =
        data || {};

    if (!studentId) {
        const error = new Error("Student ID is required");
        error.statusCode = 400;
        throw error;
    }

    if (!tutorId) {
        const error = new Error("Tutor ID is required");
        error.statusCode = 400;
        throw error;
    }

    if (!bookingId) {
        const error = new Error("Booking ID is required");
        error.statusCode = 400;
        throw error;
    }

    const coins = toPositiveBigInt(totalCoins);

    // 1. Locate student wallet
    const studentWallet = await tx.wallet.findUnique({
        where: { userId: studentId },
        select: {
            id: true,
            availableCoins: true,
            heldCoins: true,
        },
    });

    if (!studentWallet) {
        const error = new Error("Student wallet not found");
        error.statusCode = 404;
        throw error;
    }

    // 2. Locate tutor wallet
    const tutorWallet = await tx.wallet.findUnique({
        where: { userId: tutorId },
        select: {
            id: true,
            availableCoins: true,
            heldCoins: true,
        },
    });

    if (!tutorWallet) {
        const error = new Error("Tutor wallet not found");
        error.statusCode = 404;
        throw error;
    }

    // 3. Atomically capture held coins from student only if heldCoins >= coins
    const studentUpdateResult = await tx.wallet.updateMany({
        where: {
            id: studentWallet.id,
            heldCoins: { gte: coins },
        },
        data: {
            heldCoins: { decrement: coins },
        },
    });

    if (studentUpdateResult.count === 0) {
        const error = new Error(
            "Cannot capture coins: held balance is insufficient or already captured"
        );
        error.statusCode = 409;
        throw error;
    }

    // 4. Create student capture transaction
    const captureTransaction = await tx.walletTransaction.create({
        data: {
            walletId: studentWallet.id,
            bookingId,
            type: "BOOKING_CAPTURE",
            availableDelta: 0n,
            heldDelta: -coins,
            idempotencyKey: `booking_capture_${bookingId}`,
            createdBy: completedBy || null,
            note: note || null,
        },
    });

    // 5. Credit tutor's available balance
    await tx.wallet.update({
        where: { id: tutorWallet.id },
        data: {
            availableCoins: { increment: coins },
        },
    });

    // 6. Create tutor earning transaction
    const earningTransaction = await tx.walletTransaction.create({
        data: {
            walletId: tutorWallet.id,
            bookingId,
            type: "TUTOR_EARNING",
            availableDelta: coins,
            heldDelta: 0n,
            idempotencyKey: `tutor_earning_${bookingId}`,
            createdBy: completedBy || null,
            note: note || null,
        },
    });

    return {
        captureTransaction,
        earningTransaction,
    };
};

module.exports = {
    holdBookingCoins,
    releaseBookingCoins,
    captureAndDistributeBookingCoins,
};
