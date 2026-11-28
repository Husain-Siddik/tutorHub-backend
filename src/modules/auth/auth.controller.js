const authService = require("./auth.service");
const {
    registerSchema,
    loginSchema,
    refreshTokenSchema,
} = require("./auth.validation");
const { generateAccessToken } = require("../../utils/token");

// Register Controller
const register = async (req, res, next) => {
    try {
        const validatedData = registerSchema.parse(req.body);
        const userWithToken = await authService.registerUser(validatedData);

        const accessToken = generateAccessToken(userWithToken);
        const { refreshToken, ...user } = userWithToken;

        return res.status(201).json({
            success: true,
            message: "User registered successfully",
            data: {
                user,
                accessToken,
                refreshToken,
            },
        });
    } catch (error) {
        next(error);
    }
};

// Login Controller
const login = async (req, res, next) => {
    try {
        const validatedData = loginSchema.parse(req.body);
        const userWithToken = await authService.loginUser(
            validatedData.email,
            validatedData.password
        );

        const accessToken = generateAccessToken(userWithToken);
        const { refreshToken, ...user } = userWithToken;

        return res.status(200).json({
            success: true,
            message: "Login successful",
            data: {
                user,
                accessToken,
                refreshToken,
            },
        });
    } catch (error) {
        next(error);
    }
};

// Refresh Token Controller (Token Rotation & Replay Protection)
const refreshToken = async (req, res, next) => {
    try {
        const validatedBody = refreshTokenSchema.parse(req.body);
        const result = await authService.rotateRefreshToken(
            validatedBody.refreshToken
        );

        return res.status(200).json({
            success: true,
            message: "Token refreshed successfully",
            data: {
                user: result.user,
                accessToken: result.accessToken,
                refreshToken: result.refreshToken,
            },
        });
    } catch (error) {
        next(error);
    }
};

// Logout Controller
const logout = async (req, res, next) => {
    try {
        const tokenToRevoke = req.body?.refreshToken;
        const result = await authService.revokeRefreshToken(tokenToRevoke);

        return res.status(200).json({
            success: true,
            message: result.message,
        });
    } catch (error) {
        next(error);
    }
};

// Current Authenticated User Controller (/api/auth/me)
const getMe = async (req, res, next) => {
    try {
        const user = await authService.getMe(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Current user profile retrieved successfully",
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    register,
    login,
    refreshToken,
    logout,
    getMe,
};
