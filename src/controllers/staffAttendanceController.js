import { BAD_REQUEST, OPERATION_SUCCESS } from '../function/response.js';
import {
    getStaffAttendanceForDate,
    getStaffAttendanceReport as loadStaffAttendanceReport,
    saveStaffAttendance,
} from '../services/staffAttendanceService.js';
import {
    isValidAttendanceDate,
    validateStaffAttendanceReportRange,
    validateStaffAttendanceInput,
} from '../validators/staffAttendanceValidator.js';

export const getStaffAttendance = async (req, res, next) => {
    try {
        const attendanceDate = req.query.date;
        if (!isValidAttendanceDate(attendanceDate)) {
            return res.status(400).json(BAD_REQUEST('date must be a valid date in YYYY-MM-DD format.'));
        }
        const attendance = await getStaffAttendanceForDate(req.branchId, attendanceDate);
        return res.status(200).json(OPERATION_SUCCESS('Staff attendance loaded.', attendance));
    } catch (error) {
        return next(error);
    }
};

export const getStaffAttendanceReport = async (req, res, next) => {
    try {
        const { value, error } = validateStaffAttendanceReportRange(
            req.query.startDate,
            req.query.endDate,
        );
        if (error) return res.status(400).json(BAD_REQUEST(error));

        const report = await loadStaffAttendanceReport(
            req.branchId,
            value.startDate,
            value.endDate,
        );
        return res.status(200).json(OPERATION_SUCCESS('Staff attendance report loaded.', report));
    } catch (error) {
        return next(error);
    }
};

export const updateStaffAttendance = async (req, res, next) => {
    try {
        const { value, error } = validateStaffAttendanceInput(req.body);
        if (error) return res.status(400).json(BAD_REQUEST(error));
        const attendance = await saveStaffAttendance(
            req.branchId,
            value.attendanceDate,
            value.records,
            req.user.id,
        );
        return res.status(200).json(OPERATION_SUCCESS('Staff attendance saved.', attendance));
    } catch (error) {
        return next(error);
    }
};
