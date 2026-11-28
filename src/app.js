
const express = require("express");
const cors = require("cors");
const { ZodError } = require("zod");

const authRoutes = require("./modules/auth/auth.route");
const userRoutes = require("./modules/user/user.route");
const tutorRoutes = require("./modules/tutor/tutor.route");
const subjectRoutes = require("./modules/subject/subject.route");
const bookingRoutes = require("./modules/booking/booking.route");
const walletRoutes = require("./modules/wallet/wallet.route");
const reviewRoutes = require("./modules/review/review.route");
const notificationRoutes = require("./modules/notification/notification.route");
const adminRoutes = require("./modules/admin/admin.route");
const googleRoutes = require("./modules/google/google.route");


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


// --------------------------------------user Routes---------------------------------------------------//

app.use("/api/users", userRoutes);




app.use("/api/tutors", tutorRoutes);




app.use("/api/subjects", subjectRoutes);

// --------------------------------------Booking Routes------------------------------------------------//
app.use("/api/bookings", bookingRoutes);

// --------------------------------------Wallet Routes-------------------------------------------------//
app.use("/api/wallet", walletRoutes);

// --------------------------------------Review Routes-------------------------------------------------//
app.use("/api/reviews", reviewRoutes);

// --------------------------------------Notification Routes-------------------------------------------//
app.use("/api/notifications", notificationRoutes);

// --------------------------------------Admin Routes--------------------------------------------------//
app.use("/api/admin", adminRoutes);

// --------------------------------------Google Routes-------------------------------------------------//
app.use("/api/google", googleRoutes);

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

    // Prisma Unique Constraint Error
    if (error.code === "P2002") {
        return res.status(409).json({
            success: false,
            message: "This record already exists",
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
