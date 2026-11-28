const express = require("express");
const authController = require("./auth.controller");
const { authenticate } = require("../../middlewares/auth.middleware");

const router = express.Router();

// User Registration
router.post("/register", authController.register);

// User Login
router.post("/login", authController.login);

// Refresh Token (Rotation & Replay Protection)
router.post("/refresh-token", authController.refreshToken);
router.post("/refresh", authController.refreshToken);

// User Logout
router.post("/logout", authController.logout);

// Current Authenticated User
router.get("/me", authenticate, authController.getMe);

module.exports = router;
