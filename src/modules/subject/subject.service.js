const prisma = require("../../config/db");

// Get All Subjects
const getAllSubjects = async () => {
    return prisma.subject.findMany({
        select: {
            id: true,
            name: true,
            description: true,
        },
        orderBy: {
            name: "asc",
        },
    });
};

// Create Subject
const createSubject = async (subjectData) => {
    const existingSubject = await prisma.subject.findUnique({
        where: {
            name: subjectData.name,
        },
    });

    if (existingSubject) {
        throw {
            statusCode: 409,
            message: "Subject already exists",
        };
    }

    return prisma.subject.create({
        data: {
            name: subjectData.name,
            description: subjectData.description,
        },
        select: {
            id: true,
            name: true,
            description: true,
            createdAt: true,
        },
    });
};

// Update Subject
const updateSubject = async (subjectId, updateData) => {
    const existingSubject = await prisma.subject.findUnique({
        where: {
            id: subjectId,
        },
    });

    if (!existingSubject) {
        throw {
            statusCode: 404,
            message: "Subject not found",
        };
    }

    // Check duplicate name
    if (updateData.name) {
        const duplicateSubject = await prisma.subject.findUnique({
            where: {
                name: updateData.name,
            },
        });

        if (duplicateSubject && duplicateSubject.id !== subjectId) {
            throw {
                statusCode: 409,
                message: "Subject name already exists",
            };
        }
    }

    return prisma.subject.update({
        where: {
            id: subjectId,
        },
        data: updateData,
        select: {
            id: true,
            name: true,
            description: true,
            createdAt: true,
            updatedAt: true,
        },
    });
};


// Delete Subject
const deleteSubject = async (subjectId) => {
    const existingSubject = await prisma.subject.findUnique({
        where: {
            id: subjectId,
        },
    });

    if (!existingSubject) {
        throw {
            statusCode: 404,
            message: "Subject not found",
        };
    }

    // Check if subject is assigned to any tutor
    const tutorSubjectCount = await prisma.tutorSubject.count({
        where: {
            subjectId,
        },
    });

    if (tutorSubjectCount > 0) {
        throw {
            statusCode: 409,
            message: "Cannot delete subject because tutors are assigned to it",
        };
    }

    // Check if subject is used in any booking
    const bookingCount = await prisma.booking.count({
        where: {
            subjectId,
        },
    });

    if (bookingCount > 0) {
        throw {
            statusCode: 409,
            message: "Cannot delete subject because it has existing bookings",
        };
    }

    await prisma.subject.delete({
        where: {
            id: subjectId,
        },
    });

    return {
        message: "Subject deleted successfully",
    };
};




module.exports = {
    getAllSubjects,
    createSubject,
    updateSubject,
    deleteSubject,
};