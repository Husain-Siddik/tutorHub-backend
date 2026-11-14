
const authService = require("./auth.service");

const {
    registerSchema,
    loginSchema,
} = require("./auth.validation");

const { generateAccessToken } = require("../../utils/token");

// Register Controller
const register = async (req, res, next) => {
    try {
        // Validate request body
        const validatedData = registerSchema.parse(req.body);

        // Create user
        const user = await authService.registerUser(validatedData);

        // Generate JWT token
        const accessToken = generateAccessToken(user);

        return res.status(201).json({
            success: true,
            message: "User registered successfully",
            data: {
                user,
                accessToken,
            },
        });
    } catch (error) {
        next(error);
    }
};

// Login Controller
const login = async (req, res, next) => {
    try {
        // Validate request body
        const validatedData = loginSchema.parse(req.body);

        // Authenticate user
        const user = await authService.loginUser(
            validatedData.email,
            validatedData.password
        );

        // Generate JWT token
        const accessToken = generateAccessToken(user);

        return res.status(200).json({
            success: true,
            message: "Login successful",
            data: {
                user,
                accessToken,
            },
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    register,
    login,
};
