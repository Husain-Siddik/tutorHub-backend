const express = require("express");
const walletController = require("./wallet.controller");
const { authenticate } = require("../../middlewares/auth.middleware");

const router = express.Router();

// All wallet endpoints require authentication (any role)
router.use(authenticate);

// Get authenticated user's wallet
router.get("/me", walletController.getMyWallet);

// Get authenticated user's wallet transactions
router.get("/transactions", walletController.getMyTransactions);
router.get("/me/transactions", walletController.getMyTransactions);

// Mock coin top-up (development & testing only)
router.post("/mock-topup", walletController.mockTopUp);

module.exports = router;
