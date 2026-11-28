const prisma = require("../../config/db");

/**
 * Safely convert BigInt values to String for JSON serialization.
 */
const formatWallet = (wallet) => {
    if (!wallet) return null;

    return {
        id: wallet.id,
        availableCoins: wallet.availableCoins.toString(),
        heldCoins: wallet.heldCoins.toString(),
        totalCoins: (wallet.availableCoins + wallet.heldCoins).toString(),
        createdAt: wallet.createdAt,
        updatedAt: wallet.updatedAt,
    };
};

/**
 * Safely convert BigInt values in a WalletTransaction to String.
 */
const formatTransaction = (txn) => {
    if (!txn) return null;

    return {
        id: txn.id,
        type: txn.type,
        availableDelta: txn.availableDelta.toString(),
        heldDelta: txn.heldDelta.toString(),
        note: txn.note || null,
        bookingId: txn.bookingId || null,
        createdAt: txn.createdAt,
    };
};

/**
 * 1. Get the authenticated user's wallet.
 */
const getMyWallet = async (userId) => {
    const wallet = await prisma.wallet.findUnique({
        where: { userId },
        select: {
            id: true,
            availableCoins: true,
            heldCoins: true,
            createdAt: true,
            updatedAt: true,
        },
    });

    if (!wallet) {
        const error = new Error("Wallet not found for this account");
        error.statusCode = 404;
        throw error;
    }

    return formatWallet(wallet);
};

/**
 * 2. Get the authenticated user's wallet transactions with pagination and filtering.
 */
const getMyTransactions = async (userId, query) => {
    const { type, page, limit } = query;

    // First, find the user's wallet to get walletId
    const wallet = await prisma.wallet.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!wallet) {
        const error = new Error("Wallet not found for this account");
        error.statusCode = 404;
        throw error;
    }

    // Build the where clause
    const where = { walletId: wallet.id };
    if (type) {
        where.type = type;
    }

    const skip = (page - 1) * limit;

    // Run count and data queries in parallel
    const [totalCount, transactions] = await Promise.all([
        prisma.walletTransaction.count({ where }),
        prisma.walletTransaction.findMany({
            where,
            select: {
                id: true,
                type: true,
                availableDelta: true,
                heldDelta: true,
                note: true,
                bookingId: true,
                createdAt: true,
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: limit,
        }),
    ]);

    const totalPages = Math.ceil(totalCount / limit);

    return {
        transactions: transactions.map(formatTransaction),
        pagination: {
            page,
            limit,
            totalCount,
            totalPages,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1,
        },
    };
};

/**
 * 3. Safe Mock Coin Top-Up (Development & Testing only)
 */
const mockTopUp = async (userId, data) => {
    // Fail-closed environment allowlist: ONLY permit in "development" or "test"
    const allowedEnvironments = ["development", "test"];
    if (!allowedEnvironments.includes(process.env.NODE_ENV)) {
        const error = new Error(
            "Mock top-up is disabled: endpoint is only permitted in development or test environments"
        );
        error.statusCode = 403;
        throw error;
    }

    const { coins, idempotencyKey } = data;
    const coinAmount = BigInt(coins);
    const prefixedKey = `mock_topup_${userId}_${idempotencyKey.trim()}`;

    // Pre-check for duplicate idempotency key
    const existingTxn = await prisma.walletTransaction.findUnique({
        where: { idempotencyKey: prefixedKey },
    });

    if (existingTxn) {
        const error = new Error("Duplicate request: this top-up has already been processed");
        error.statusCode = 409;
        throw error;
    }

    return prisma.$transaction(async (tx) => {
        // Locate user's wallet
        const wallet = await tx.wallet.findUnique({
            where: { userId },
            select: { id: true, availableCoins: true, heldCoins: true },
        });

        if (!wallet) {
            const error = new Error("Wallet not found for this account");
            error.statusCode = 404;
            throw error;
        }

        // Increment available balance
        const updatedWallet = await tx.wallet.update({
            where: { id: wallet.id },
            data: {
                availableCoins: { increment: coinAmount },
            },
            select: {
                id: true,
                availableCoins: true,
                heldCoins: true,
                createdAt: true,
                updatedAt: true,
            },
        });

        // Create transaction ledger record
        const transaction = await tx.walletTransaction.create({
            data: {
                walletId: wallet.id,
                type: "ADMIN_CREDIT",
                availableDelta: coinAmount,
                heldDelta: 0n,
                idempotencyKey: prefixedKey,
                note: `Development/test mock coin top-up: +${coins} coins`,
                createdBy: userId,
            },
        });

        return {
            wallet: formatWallet(updatedWallet),
            transaction: formatTransaction(transaction),
        };
    });
};

module.exports = {
    getMyWallet,
    getMyTransactions,
    mockTopUp,
};
