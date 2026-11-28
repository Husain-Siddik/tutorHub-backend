const reviewService = require("./review.service");
const {
    createReviewSchema,
    reviewQuerySchema,
    tutorIdParamSchema,
} = require("./review.validation");

// 1. Create a Review (STUDENT only)
const createReview = async (req, res, next) => {
    try {
        const validatedData = createReviewSchema.parse(req.body);
        const review = await reviewService.createReview(
            req.user.id,
            validatedData
        );

        return res.status(201).json({
            success: true,
            message: "Review created successfully",
            data: review,
        });
    } catch (error) {
        next(error);
    }
};

// 2. Get Student's Submitted Reviews (STUDENT only)
const getMyReviews = async (req, res, next) => {
    try {
        const validatedQuery = reviewQuerySchema.parse(req.query);
        const result = await reviewService.getMyReviews(
            req.user.id,
            validatedQuery
        );

        return res.status(200).json({
            success: true,
            message: "Reviews retrieved successfully",
            data: result.reviews,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 3. Get Received Reviews (TUTOR only)
const getReceivedReviews = async (req, res, next) => {
    try {
        const validatedQuery = reviewQuerySchema.parse(req.query);
        const result = await reviewService.getReceivedReviews(
            req.user.id,
            validatedQuery
        );

        return res.status(200).json({
            success: true,
            message: "Received reviews retrieved successfully",
            data: result.reviews,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// 4. Get Public Tutor Reviews
const getTutorReviews = async (req, res, next) => {
    try {
        const { tutorId } = tutorIdParamSchema.parse(req.params);
        const validatedQuery = reviewQuerySchema.parse(req.query);

        const result = await reviewService.getTutorReviews(
            tutorId,
            validatedQuery
        );

        return res.status(200).json({
            success: true,
            message: "Tutor reviews retrieved successfully",
            data: result.reviews,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    createReview,
    getMyReviews,
    getReceivedReviews,
    getTutorReviews,
};
