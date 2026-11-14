
const express = require("express");
const authController = require("./auth.controller");

const router = express.Router();

// User Registration
router.post("/register", authController.register);

// User Login
router.post("/login", authController.login);

module.exports = router;
