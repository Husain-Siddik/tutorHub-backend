const express = require("express");
const googleController = require("./google.controller");
const { authenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

const router = express.Router();

// OAuth callback endpoint (receives browser redirect from Google with state & code)
router.get("/callback", googleController.handleCallback);

// Private Tutor-only routes
router.use(authenticate, authorize("TUTOR"));

router.get("/connect", googleController.connectGoogle);
router.get("/status", googleController.getStatus);
router.delete("/disconnect", googleController.disconnectGoogle);

module.exports = router;
