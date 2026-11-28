
const prisma = require("../../config/db");
const bcrypt = require("bcrypt");

const uploadImage = require("../../utils/uploadImage");
const cloudinary = require("../../config/cloudinary");

const formatTime = (date) => {
    if (!date || isNaN(new Date(date).getTime())) return "00:00";
    const d = new Date(date);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(
        d.getUTCMinutes()
    ).padStart(2, "0")}`;
};


// Get Own Profile
const getMyProfile = async (userId) => {
    const user = await prisma.user.findUnique({
        where: {
            id: userId,
        },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
            profileImage: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
            tutorProfile: {
                select: {
                    id: true,
                    bio: true,
                    hourlyRateCoins: true,
                    isVerified: true,
                },
            },
            wallet: {
                select: {
                    id: true,
                    availableCoins: true,
                    heldCoins: true,
                },
            },
        },
    });

    if (!user) {
        const error = new Error("User not found");
        error.statusCode = 404;
        throw error;
    }

    const formattedWallet = user.wallet
        ? {
              id: user.wallet.id,
              availableCoins: user.wallet.availableCoins.toString(),
              heldCoins: user.wallet.heldCoins.toString(),
              totalCoins: (
                  user.wallet.availableCoins + user.wallet.heldCoins
              ).toString(),
          }
        : null;

    return {
        ...user,
        wallet: formattedWallet,
    };
};

// Update Own Profile
const updateMyProfile = async (userId, userData) => {
    const user = await prisma.user.update({
        where: {
            id: userId,
        },
        data: {
            name: userData.name,
        },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
            profileImage: true,
            updatedAt: true,
        },
    });

    return user;
};

// Change Password
const changePassword = async (
    userId,
    currentPassword,
    newPassword
) => {
    // Find user
    const user = await prisma.user.findUnique({
        where: {
            id: userId,
        },
        select: {
            id: true,
            password: true,
        },
    });

    if (!user) {
        const error = new Error("User not found");
        error.statusCode = 404;
        throw error;
    }

    // Verify current password
    const isPasswordValid = await bcrypt.compare(
        currentPassword,
        user.password
    );

    if (!isPasswordValid) {
        const error = new Error("Current password is incorrect");
        error.statusCode = 400;
        throw error;
    }

    // Prevent using the same password
    const isSamePassword = await bcrypt.compare(
        newPassword,
        user.password
    );

    if (isSamePassword) {
        const error = new Error(
            "New password must be different from current password"
        );
        error.statusCode = 400;
        throw error;
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, 12);

    // Update password
    await prisma.user.update({
        where: {
            id: userId,
        },
        data: {
            password: hashedPassword,
        },
    });

    return true;
};


// Get Public User Profile by User ID
const getUserById = async (userId) => {
    const user = await prisma.user.findUnique({
        where: {
            id: userId,
        },
        select: {
            id: true,
            name: true,
            role: true,
            profileImage: true,
            isActive: true,
            createdAt: true,

            tutorProfile: {
                select: {
                    bio: true,
                    hourlyRateCoins: true,

                    subjects: {
                        select: {
                            subject: {
                                select: {
                                    id: true,
                                    name: true,
                                },
                            },
                        },
                    },

                    availabilities: {
                        where: {
                            isActive: true,
                        },
                        select: {
                            id: true,
                            dayOfWeek: true,
                            startTime: true,
                            endTime: true,
                            timezone: true,
                            isActive: true,
                        },
                        orderBy: [
                            { dayOfWeek: "asc" },
                            { startTime: "asc" },
                        ],
                    },
                },
            },
        },
    });

    // Check user existence, active status, and admin privacy protection
    if (!user || !user.isActive || user.role === "ADMIN") {
        const error = new Error("User not found");
        error.statusCode = 404;
        throw error;
    }

    // Role-specific response construction
    if (user.role === "STUDENT") {
        return {
            id: user.id,
            name: user.name,
            role: user.role,
            profileImage: user.profileImage,
            createdAt: user.createdAt,
            tutorProfile: null,
        };
    }

    if (user.role === "TUTOR") {
        // Enforce data integrity: A user with role TUTOR must have an associated TutorProfile
        if (!user.tutorProfile) {
            const error = new Error(
                "Tutor profile data integrity error: profile record is missing"
            );
            error.statusCode = 500;
            throw error;
        }

        const formattedAvailabilities = (user.tutorProfile.availabilities || []).map(
            (item) => ({
                id: item.id,
                dayOfWeek: item.dayOfWeek,
                startTime: formatTime(item.startTime),
                endTime: formatTime(item.endTime),
                timezone: item.timezone,
                isActive: item.isActive,
            })
        );

        return {
            id: user.id,
            name: user.name,
            role: user.role,
            profileImage: user.profileImage,
            createdAt: user.createdAt,
            tutorProfile: {
                bio: user.tutorProfile.bio,
                hourlyRateCoins: user.tutorProfile.hourlyRateCoins,
                subjects: user.tutorProfile.subjects.map(
                    (item) => item.subject
                ),
                availabilitySlots: formattedAvailabilities,
                availabilities: formattedAvailabilities,
            },
        };
    }

    // Any other unexpected role returns 404
    const error = new Error("User not found");
    error.statusCode = 404;
    throw error;
};


// Upload Profile Image
const uploadProfileImage = async (userId, fileBuffer) => {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
            profileImagePublicId: true,
        },
    });

    if (!user) {
        const error = new Error("User not found");
        error.statusCode = 404;
        throw error;
    }

    const uploadedImage = await uploadImage(fileBuffer);

    let updatedUser;

    try {
        updatedUser = await prisma.user.update({
            where: { id: userId },
            data: {
                profileImage: uploadedImage.url,
                profileImagePublicId: uploadedImage.publicId,
            },
            select: {
                id: true,
                name: true,
                profileImage: true,
                updatedAt: true,
            },
        });
    } catch (error) {
        await cloudinary.uploader
            .destroy(uploadedImage.publicId)
            .catch(() => { });

        throw error;
    }

    // Delete old image after successful database update
    if (user.profileImagePublicId) {
        await cloudinary.uploader
            .destroy(user.profileImagePublicId)
            .catch((error) => {
                console.error("Old profile image deletion failed:", error);
            });
    }

    return updatedUser;
};


module.exports = {
    getMyProfile,
    updateMyProfile,
    changePassword,
    getUserById,
    uploadProfileImage
};
