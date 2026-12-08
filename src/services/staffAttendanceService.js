import { Op } from 'sequelize';
import database from '../config/database.js';
import User, { STAFF_ROLES } from '../models/user.model.js';
import { StaffProfile } from '../models/staffProfile.model.js';
import StaffAttendanceRecord from '../models/staffAttendance.model.js';

export class StaffAttendanceError extends Error {
    constructor(statusCode, message, code = 'STAFF_ATTENDANCE_ERROR') {
        super(message);
        this.name = 'StaffAttendanceError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const findEligibleStaff = (branchId, staffIds) => User.findAll({
    where: {
        branchId,
        role: { [Op.in]: STAFF_ROLES },
        isActive: true,
        status: 'active',
        ...(staffIds ? { id: { [Op.in]: staffIds } } : {}),
    },
    attributes: ['id', 'firstName', 'lastName', 'role'],
    order: [['firstName', 'ASC'], ['lastName', 'ASC']],
});

export async function getStaffAttendanceForDate(branchId, attendanceDate) {
    const staff = await findEligibleStaff(branchId);
    if (staff.length === 0) return [];

    const staffIds = staff.map(({ id }) => id);
    const [profiles, records] = await Promise.all([
        StaffProfile.findAll({
            where: { userId: { [Op.in]: staffIds } },
            attributes: ['userId', 'employeeId'],
        }),
        StaffAttendanceRecord.findAll({
            where: { branchId, attendanceDate, staffId: { [Op.in]: staffIds } },
            attributes: ['staffId', 'status', 'recordedBy', 'updatedAt'],
        }),
    ]);
    const profileByUser = new Map(profiles.map((profile) => [profile.userId, profile]));
    const attendanceByUser = new Map(records.map((record) => [record.staffId, record]));

    return staff.map((member) => {
        const profile = profileByUser.get(member.id);
        const attendance = attendanceByUser.get(member.id);
        return {
            staffId: member.id,
            firstName: member.firstName,
            lastName: member.lastName,
            role: member.role,
            employeeId: profile?.employeeId || null,
            attendanceStatus: attendance?.status || null,
            recordedBy: attendance?.recordedBy || null,
            updatedAt: attendance?.updatedAt || null,
        };
    });
}

export async function getStaffAttendanceReport(branchId, startDate, endDate) {
    const staff = await findEligibleStaff(branchId);
    if (staff.length === 0) return { staff: [], records: [] };

    const staffIds = staff.map(({ id }) => id);
    const [profiles, records] = await Promise.all([
        StaffProfile.findAll({
            where: { userId: { [Op.in]: staffIds } },
            attributes: ['userId', 'employeeId'],
        }),
        StaffAttendanceRecord.findAll({
            where: {
                branchId,
                attendanceDate: { [Op.between]: [startDate, endDate] },
                staffId: { [Op.in]: staffIds },
            },
            attributes: ['staffId', 'attendanceDate', 'status'],
            order: [['attendanceDate', 'ASC']],
        }),
    ]);
    const profileByUser = new Map(profiles.map((profile) => [profile.userId, profile]));

    return {
        staff: staff.map((member) => ({
            staffId: member.id,
            firstName: member.firstName,
            lastName: member.lastName,
            role: member.role,
            employeeId: profileByUser.get(member.id)?.employeeId || null,
        })),
        records: records.map((record) => ({
            staffId: record.staffId,
            attendanceDate: record.attendanceDate,
            status: record.status,
        })),
    };
}

export async function saveStaffAttendance(branchId, attendanceDate, records, recordedBy) {
    const staffIds = records.map(({ staffId }) => staffId);
    const eligibleStaff = await findEligibleStaff(branchId, staffIds);
    if (eligibleStaff.length !== staffIds.length) {
        throw new StaffAttendanceError(
            400,
            'One or more staff members are inactive or do not belong to the selected branch.',
            'INVALID_BRANCH_STAFF',
        );
    }

    await database.sequelize.transaction(async (transaction) => {
        await StaffAttendanceRecord.bulkCreate(records.map(({ staffId, status }) => ({
            branchId,
            staffId,
            attendanceDate,
            status,
            recordedBy,
        })), {
            transaction,
            updateOnDuplicate: ['status', 'recordedBy', 'updatedAt'],
        });
    });

    return getStaffAttendanceForDate(branchId, attendanceDate);
}
