export const STAFF_ATTENDANCE_STATUSES = Object.freeze([
    'present',
    'absent',
    'half_day',
    'leave',
]);

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidAttendanceDate(value) {
    if (typeof value !== 'string' || !datePattern.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validateStaffAttendanceReportRange(startDate, endDate) {
    if (!isValidAttendanceDate(startDate) || !isValidAttendanceDate(endDate)) {
        return { error: 'startDate and endDate must be valid dates in YYYY-MM-DD format.' };
    }

    const start = Date.parse(`${startDate}T00:00:00.000Z`);
    const end = Date.parse(`${endDate}T00:00:00.000Z`);
    const dayCount = (end - start) / 86_400_000 + 1;
    if (dayCount < 1) return { error: 'endDate must be on or after startDate.' };
    if (dayCount > 31) return { error: 'Attendance reports cannot exceed 31 days.' };

    return { value: { startDate, endDate } };
}

export function validateStaffAttendanceInput(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'An attendance record object is required.' };
    }

    const unsupported = Object.keys(input).find((key) => !['attendanceDate', 'records'].includes(key));
    if (unsupported) return { error: `Unsupported attendance field: ${unsupported}.` };
    if (!isValidAttendanceDate(input.attendanceDate)) {
        return { error: 'attendanceDate must be a valid date in YYYY-MM-DD format.' };
    }
    if (!Array.isArray(input.records) || input.records.length === 0) {
        return { error: 'records must contain at least one staff attendance entry.' };
    }

    const staffIds = new Set();
    const records = [];
    for (const record of input.records) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
            return { error: 'Each attendance entry must be an object.' };
        }
        const extraField = Object.keys(record).find((key) => !['staffId', 'status'].includes(key));
        if (extraField) return { error: `Unsupported attendance entry field: ${extraField}.` };
        if (typeof record.staffId !== 'string' || !uuidPattern.test(record.staffId)) {
            return { error: 'Every attendance entry must have a valid staffId.' };
        }
        if (staffIds.has(record.staffId)) {
            return { error: 'A staff member can only appear once per attendance submission.' };
        }
        if (!STAFF_ATTENDANCE_STATUSES.includes(record.status)) {
            return { error: `status must be one of: ${STAFF_ATTENDANCE_STATUSES.join(', ')}.` };
        }
        staffIds.add(record.staffId);
        records.push({ staffId: record.staffId, status: record.status });
    }

    return { value: { attendanceDate: input.attendanceDate, records } };
}
