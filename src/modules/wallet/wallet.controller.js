const walletService = require("./wallet.service");
const {
    walletTransactionQuerySchema,
    mockTopUpSchema,
} = require("./wallet.validation");

// 1. Get authenticated user's wallet
const getMyWallet = async (req, res, next) => {
    try {
        const wallet = await walletService.getMyWallet(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Wallet retrieved successfully",
            data: wallet,
        });
    } catch (error) {
        next(error);
    }
};

// 2. Get authenticated user's wallet transactions
const getMyTransactions = async (req, res, next) => {
    try {
        const validatedQuery = walletTransactionQuerySchema.parse(req.query);
        const result = await walletService.getMyTransactions(
            req.user.id,
            validatedQuery
        );

        return res.status(200).json({
            success: true,
            message: "Wallet transactions retrieved successfully",
            data: result.transactions,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 3. Safe Mock coin top-up (development & testing only)
const mockTopUp = async (req, res, next) => {
    try {
        const validatedBody = mockTopUpSchema.parse(req.body);
        const result = await walletService.mockTopUp(
            req.user.id,
            validatedBody
        );

        return res.status(200).json({
            success: true,
            message: "Mock coin top-up completed successfully",
            data: result,
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    getMyWallet,
    getMyTransactions,
    mockTopUp,
};
