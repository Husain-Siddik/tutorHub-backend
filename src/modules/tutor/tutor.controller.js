const tutorService = require("./tutor.service");

const {
    createTutorProfileSchema,
    updateTutorProfileSchema,
    addTutorSubjectSchema,
    createAvailabilitySchema,
    updateAvailabilitySchema,
    getTutorsQuerySchema,
    availabilityIdSchema,
    tutorBusySlotsParamsSchema,
    tutorBusySlotsQuerySchema,
} = require("./tutor.validation");

// Create Tutor Profile
const createTutorProfile = async (req, res, next) => {
    try {
        const validatedData = createTutorProfileSchema.parse(req.body);

        const profile = await tutorService.createTutorProfile(
            req.user.id,
            validatedData
        );

        return res.status(201).json({
            success: true,
            message: "Tutor profile created successfully",
            data: profile,
        });
    } catch (error) {
        next(error);
    }
};

// Get Own Tutor Profile
const getMyTutorProfile = async (req, res, next) => {
    try {
        const profile = await tutorService.getMyTutorProfile(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Tutor profile retrieved successfully",
            data: profile,
        });
    } catch (error) {
        next(error);
    }
};

// Update Tutor Profile
const updateTutorProfile = async (req, res, next) => {
    try {
        const validatedData = updateTutorProfileSchema.parse(req.body);

        const profile = await tutorService.updateTutorProfile(
            req.user.id,
            validatedData
        );

        return res.status(200).json({
            success: true,
            message: "Tutor profile updated successfully",
            data: profile,
        });
    } catch (error) {
        next(error);
    }
};

// Add Subject to Tutor
const addTutorSubject = async (req, res, next) => {
    try {
        const validatedData = addTutorSubjectSchema.parse(req.body);

        const tutorSubject = await tutorService.addTutorSubject(
            req.user.id,
            validatedData.subjectId
        );

        return res.status(201).json({
            success: true,
            message: "Subject added successfully",
            data: tutorSubject,
        });
    } catch (error) {
        next(error);
    }
};

// Remove Subject from Tutor
const removeTutorSubject = async (req, res, next) => {
    try {
        const validatedData = addTutorSubjectSchema.parse({
            subjectId: req.params.subjectId,
        });

        await tutorService.removeTutorSubject(
            req.user.id,
            validatedData.subjectId
        );

        return res.status(200).json({
            success: true,
            message: "Subject removed successfully",
        });
    } catch (error) {
        next(error);
    }
};

// Get Tutor Subjects
const getMyTutorSubjects = async (req, res, next) => {
    try {
        const subjects = await tutorService.getMyTutorSubjects(req.user.id);

        return res.status(200).json({
            success: true,
            message: "Tutor subjects retrieved successfully",
            data: subjects,
        });
    } catch (error) {
        next(error);
    }
};


// Create Tutor Availability
const createAvailability = async (req, res, next) => {
    try {
        const validatedData = createAvailabilitySchema.parse(req.body);

        const availability = await tutorService.createAvailability(
            req.user.id,
            validatedData
        );

        return res.status(201).json({
            success: true,
            message: "Availability created successfully",
            data: availability,
        });
    } catch (error) {
        next(error);
    }
};

// Get Tutor Availabilities
const getMyAvailabilities = async (req, res, next) => {
    try {
        const availabilities = await tutorService.getMyAvailabilities(
            req.user.id
        );

        return res.status(200).json({
            success: true,
            message: "Availabilities retrieved successfully",
            data: availabilities,
        });
    } catch (error) {
        next(error);
    }
};

// Update Availability
const updateAvailability = async (req, res, next) => {
    try {
        const { availabilityId } = availabilityIdSchema.parse(req.params);

        const validatedData = updateAvailabilitySchema.parse(req.body);

        const availability = await tutorService.updateAvailability(
            req.user.id,
            availabilityId,
            validatedData
        );

        return res.status(200).json({
            success: true,
            message: "Availability updated successfully",
            data: availability,
        });
    } catch (error) {
        next(error);
    }
};

// Delete Availability
const deleteAvailability = async (req, res, next) => {
    try {
        const { availabilityId } = availabilityIdSchema.parse(req.params);

        const result = await tutorService.deleteAvailability(
            req.user.id,
            availabilityId
        );

        return res.status(200).json({
            success: true,
            message: result.message,
        });
    } catch (error) {
        next(error);
    }
};

// Get Tutors (Public Listing)
const getTutors = async (req, res, next) => {
    try {
        const validatedQuery = getTutorsQuerySchema.parse(req.query);

        const result = await tutorService.getTutors(validatedQuery);

        return res.status(200).json({
            success: true,
            message: "Tutors fetched successfully",
            data: result.tutors,
            pagination: result.pagination,
        });
    } catch (error) {
        next(error);
    }
};

// Get Privacy-Safe Busy Slots for a Tutor
const getTutorBusySlots = async (req, res, next) => {
    try {
        const { tutorId } = tutorBusySlotsParamsSchema.parse(req.params);
        const { startDate, endDate } = tutorBusySlotsQuerySchema.parse(req.query);

        const busySlots = await tutorService.getTutorBusySlots(
            tutorId,
            startDate,
            endDate
        );

        return res.status(200).json({
            success: true,
            message: "Tutor busy slots retrieved successfully",
            data: busySlots,
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    createTutorProfile,
    getMyTutorProfile,
    updateTutorProfile,

    addTutorSubject,
    removeTutorSubject,
    getMyTutorSubjects,

    createAvailability,
    getMyAvailabilities,
    updateAvailability,
    deleteAvailability,
    getTutors,
    getTutorBusySlots,
};