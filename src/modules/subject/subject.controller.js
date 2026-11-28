const subjectService = require("./subject.service");

const {
    createSubjectSchema,
    updateSubjectSchema,
    subjectIdSchema,
} = require("./subject.validation");

// Get All Subjects
const getAllSubjects = async (req, res, next) => {
    try {
        const subjects = await subjectService.getAllSubjects();

        return res.status(200).json({
            success: true,
            message: "Subjects fetched successfully",
            data: subjects,
        });
    } catch (error) {
        next(error);
    }
};

// Create Subject
const createSubject = async (req, res, next) => {
    try {
        const validatedData = createSubjectSchema.parse(req.body);

        const subject = await subjectService.createSubject(validatedData);

        return res.status(201).json({
            success: true,
            message: "Subject created successfully",
            data: subject,
        });
    } catch (error) {
        next(error);
    }
};

// Update Subject
const updateSubject = async (req, res, next) => {
    try {
        const { subjectId } = subjectIdSchema.parse(req.params);

        const validatedData = updateSubjectSchema.parse(req.body);

        const subject = await subjectService.updateSubject(
            subjectId,
            validatedData
        );

        return res.status(200).json({
            success: true,
            message: "Subject updated successfully",
            data: subject,
        });
    } catch (error) {
        next(error);
    }
};

// Delete Subject
const deleteSubject = async (req, res, next) => {
    try {
        const { subjectId } = subjectIdSchema.parse(req.params);

        const result = await subjectService.deleteSubject(subjectId);

        return res.status(200).json({
            success: true,
            message: result.message,
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    getAllSubjects,
    createSubject,
    updateSubject,
    deleteSubject
};