
const express = require("express");
const cors = require("cors");
const { ZodError } = require("zod");
const authRoutes = require("./modules/auth/auth.route");

const app = express();

// Middlewares
app.use(cors());
app.use(express.json());

// Health Check
app.get("/api/health", (req, res) => {
    res.status(200).json({
        success: true,
        message: "TutorHub API is running",
    });
});

// --------------------------------------Auth Routes---------------------------------------------------//
app.use("/api/auth", authRoutes);


// --------------------------------------Auth Routes---------------------------------------------------//



//------------------------------------ Global Error Handler-----------------------------------------//
app.use((error, req, res, next) => {
    const isDevelopment = process.env.NODE_ENV === "development";

    // Development / Production Logging
    if (isDevelopment) {
        console.error(error);
    } else {
        console.error({
            message: error.message,
            statusCode: error.statusCode || 500,
            path: req.originalUrl,
            method: req.method,
        });
    }

    // Zod Validation Error
    if (error instanceof ZodError) {
        return res.status(400).json({
            success: false,
            message: "Validation failed",
            errors: error.issues.map((issue) => ({
                field: issue.path.join("."),
                message: issue.message,
            })),
            ...(isDevelopment && {
                stack: error.stack,
            }),
        });
    }

    // Custom Error
    const statusCode = error.statusCode || 500;

    return res.status(statusCode).json({
        success: false,
        message:
            statusCode >= 500
                ? "Internal server error"
                : error.message,
        ...(isDevelopment && {
            stack: error.stack,
        }),
    });
});




module.exports = app;
