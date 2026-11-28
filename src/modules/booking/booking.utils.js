// Booking Utility Functions

/**
 * Format raw Booking record from Prisma so BigInt values (e.g. totalCoins)
 * are safely serialized to String without precision loss or JSON.stringify errors.
 */
const formatBooking = (booking) => {
    if (!booking) return null;

    const formatted = { ...booking };
    if (formatted.totalCoins !== undefined && formatted.totalCoins !== null) {
        formatted.totalCoins = formatted.totalCoins.toString();
    }
    return formatted;
};

/**
 * Format a list of raw Booking records.
 */
const formatBookingList = (bookings) => {
    if (!Array.isArray(bookings)) return [];
    return bookings.map(formatBooking);
};

/**
 * Calculate totalCoins based on hourly rate and duration in minutes.
 * Formula: totalCoins = Math.ceil((hourlyRateCoins * durationMinutes) / 60)
 * Returns BigInt for Prisma storage.
 */
const calculateTotalCoins = (hourlyRateCoins, durationMinutes) => {
    const calculated = Math.ceil((hourlyRateCoins * durationMinutes) / 60);
    return BigInt(calculated);
};

/**
 * Format Prisma @db.Time(0) Date to "HH:mm" string
 */
const formatTime = (date) => {
    return `${String(date.getUTCHours()).padStart(2, "0")}:${String(
        date.getUTCMinutes()
    ).padStart(2, "0")}`;
};

/**
 * Extract dayOfWeek (0 = Sunday to 6 = Saturday), timeString ("HH:mm"),
 * and dateString ("YYYY-MM-DD") for a given Date in a specific IANA timezone.
 */
const getTimeInTimezone = (date, timezone) => {
    const tz = timezone || "Asia/Dhaka";

    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        weekday: "short",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    });

    const parts = formatter.formatToParts(date);
    const partMap = {};
    for (const part of parts) {
        partMap[part.type] = part.value;
    }

    const weekdayMap = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
    };

    const dayOfWeek = weekdayMap[partMap.weekday];
    const timeString = `${partMap.hour}:${partMap.minute}`;
    const dateString = `${partMap.year}-${partMap.month}-${partMap.day}`;

    return {
        dayOfWeek,
        timeString,
        dateString,
    };
};

/**
 * Validate that a requested [startsAt, endsAt] interval:
 * 1. Does not cross midnight in the tutor's configured timezone.
 * 2. Falls strictly within at least one active TutorAvailability slot for that day.
 */
const validateAvailabilityAndMidnight = (
    availabilities,
    startsAtDate,
    endsAtDate,
    timezone
) => {
    const tz = timezone || "Asia/Dhaka";
    const startInfo = getTimeInTimezone(startsAtDate, tz);
    const endInfo = getTimeInTimezone(endsAtDate, tz);

    // Guard: Disallow cross-midnight bookings
    if (startInfo.dateString !== endInfo.dateString) {
        const error = new Error(
            "Cross-midnight bookings in the tutor's timezone are not supported. Please split into separate daily sessions."
        );
        error.statusCode = 400;
        throw error;
    }

    if (!availabilities || availabilities.length === 0) {
        const error = new Error(
            "The tutor has not set up any availability schedules."
        );
        error.statusCode = 400;
        throw error;
    }

    // Filter active availability slots for the matching day of week
    const matchingDaySlots = availabilities.filter(
        (slot) => slot.isActive && slot.dayOfWeek === startInfo.dayOfWeek
    );

    if (matchingDaySlots.length === 0) {
        const error = new Error(
            "The tutor is not available on this day of the week."
        );
        error.statusCode = 400;
        throw error;
    }

    // Check if the requested time interval falls completely inside any active slot
    const isContained = matchingDaySlots.some((slot) => {
        const slotStart = formatTime(slot.startTime);
        const slotEnd = formatTime(slot.endTime);

        return (
            startInfo.timeString >= slotStart && endInfo.timeString <= slotEnd
        );
    });

    if (!isContained) {
        const error = new Error(
            "The requested booking time does not fall within the tutor's available schedule."
        );
        error.statusCode = 400;
        throw error;
    }

    return true;
};

module.exports = {
    formatBooking,
    formatBookingList,
    calculateTotalCoins,
    formatTime,
    getTimeInTimezone,
    validateAvailabilityAndMidnight,
};
