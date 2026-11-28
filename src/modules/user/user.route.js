
const express = require("express");
const userController = require("./user.controller");
const { authenticate } = require("../../middlewares/auth.middleware");

const upload = require("../../middlewares/upload.middleware");

const router = express.Router();

// Get Own Profile
router.get("/me", authenticate, userController.getMyProfile);

// Update Own Profile
router.patch("/me", authenticate, userController.updateMyProfile);

// Change Password
router.patch(
    "/change-password",
    authenticate,
    userController.changePassword
);

// Upload Profile Image
router.patch(
    "/me/profile-image",
    authenticate,
    upload.single("profileImage"),
    userController.uploadProfileImage
);


// Get Public Tutor Profile
router.get("/:userId", userController.getUserById);

module.exports = router;
