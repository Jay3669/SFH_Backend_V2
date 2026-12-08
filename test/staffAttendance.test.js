import test from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import database from '../src/config/database.js';
import User from '../src/models/user.model.js';
import { StaffProfile } from '../src/models/staffProfile.model.js';
import StaffAttendanceRecord from '../src/models/staffAttendance.model.js';
import {
    getStaffAttendanceForDate,
    getStaffAttendanceReport,
    saveStaffAttendance,
} from '../src/services/staffAttendanceService.js';
import {
    validateStaffAttendanceInput,
    validateStaffAttendanceReportRange,
} from '../src/validators/staffAttendanceValidator.js';

const branchId = 'c8c359eb-e8de-4ea8-94b0-d681c6542c56';
const staffId = '273d2b88-c9e6-4334-9f4f-21ebcbb83759';
const managerId = '2a6bfe91-1fa7-4769-b49f-ddbcc0fce55b';

test('attendance input requires valid dates, unique staff, and supported statuses', () => {
    const valid = validateStaffAttendanceInput({
        attendanceDate: '2026-11-29',
        records: [{ staffId, status: 'half_day' }],
    });
    assert.deepEqual(valid.value, {
        attendanceDate: '2026-11-29',
        records: [{ staffId, status: 'half_day' }],
    });

    test('attendance report ranges allow complete weeks and months but reject invalid or oversized ranges', () => {
        assert.deepEqual(validateStaffAttendanceReportRange('2026-11-02', '2026-11-08').value, {
            startDate: '2026-11-02',
            endDate: '2026-11-08',
        });
        assert.deepEqual(validateStaffAttendanceReportRange('2026-02-01', '2026-02-28').value, {
            startDate: '2026-02-01',
            endDate: '2026-02-28',
        });
        assert.match(validateStaffAttendanceReportRange('2026-12-01', '2026-11-30').error, /on or after/);
        assert.match(validateStaffAttendanceReportRange('2026-01-01', '2026-02-01').error, /31 days/);
        assert.match(validateStaffAttendanceReportRange('2026-02-30', '2026-03-01').error, /valid dates/);
    });

    assert.match(validateStaffAttendanceInput({
        attendanceDate: '2026-02-30',
        records: [{ staffId, status: 'present' }],
    }).error, /valid date/);
    assert.match(validateStaffAttendanceInput({
        attendanceDate: '2026-11-29',
        records: [
            { staffId, status: 'present' },
            { staffId, status: 'absent' },
        ],
    }).error, /once per attendance/);
    assert.match(validateStaffAttendanceInput({
        attendanceDate: '2026-11-29',
        records: [{ staffId, status: 'unknown' }],
    }).error, /status must be one of/);
});

test('attendance uniqueness index targets the physical snake-case columns', () => {
    const query = database.sequelize.getQueryInterface().queryGenerator.addIndexQuery(
        StaffAttendanceRecord.getTableName(),
        StaffAttendanceRecord.options.indexes[0],
        StaffAttendanceRecord.options,
    );
    assert.match(query, /"branch_id", "staff_id", "attendance_date"/);
    assert.doesNotMatch(query, /"branchId"|"staffId"|"attendanceDate"/);
});

test('daily attendance is returned with the requested branch and date', async (t) => {
    t.mock.method(User, 'findAll', async (options) => {
        assert.equal(options.where.branchId, branchId);
        assert.equal(options.where.isActive, true);
        return [{ id: staffId, firstName: 'Alex', lastName: 'Lee', role: 'employee' }];
    });
    t.mock.method(StaffProfile, 'findAll', async () => [
        { userId: staffId, employeeId: 'SFH0001' },
    ]);
    t.mock.method(StaffAttendanceRecord, 'findAll', async (options) => {
        assert.equal(options.where.branchId, branchId);
        assert.equal(options.where.attendanceDate, '2026-11-29');
        return [{
            staffId,
            status: 'present',
            recordedBy: managerId,
            updatedAt: '2026-11-29T04:00:00.000Z',
        }];
    });

    const result = await getStaffAttendanceForDate(branchId, '2026-11-29');
    assert.deepEqual(result, [{
        staffId,
        firstName: 'Alex',
        lastName: 'Lee',
        role: 'employee',
        employeeId: 'SFH0001',
        attendanceStatus: 'present',
        recordedBy: managerId,
        updatedAt: '2026-11-29T04:00:00.000Z',
    }]);
});

test('attendance report returns branch staff and attendance within the requested date range', async (t) => {
    t.mock.method(User, 'findAll', async () => [
        { id: staffId, firstName: 'Alex', lastName: 'Lee', role: 'employee' },
    ]);
    t.mock.method(StaffProfile, 'findAll', async () => [
        { userId: staffId, employeeId: 'SFH0001' },
    ]);
    t.mock.method(StaffAttendanceRecord, 'findAll', async (options) => {
        assert.deepEqual(options.where, {
            branchId,
            attendanceDate: { [Op.between]: ['2026-11-23', '2026-11-29'] },
            staffId: { [Op.in]: [staffId] },
        });
        assert.deepEqual(options.attributes, ['staffId', 'attendanceDate', 'status']);
        return [{
            staffId,
            attendanceDate: '2026-11-23',
            status: 'present',
        }];
    });

    const result = await getStaffAttendanceReport(branchId, '2026-11-23', '2026-11-29');
    assert.deepEqual(result, {
        staff: [{
            staffId,
            firstName: 'Alex',
            lastName: 'Lee',
            role: 'employee',
            employeeId: 'SFH0001',
        }],
        records: [{
            staffId,
            attendanceDate: '2026-11-23',
            status: 'present',
        }],
    });
});

test('attendance cannot be saved for staff outside the selected branch', async (t) => {
    t.mock.method(User, 'findAll', async () => []);
    let writeAttempted = false;
    t.mock.method(StaffAttendanceRecord, 'bulkCreate', async () => {
        writeAttempted = true;
    });

    await assert.rejects(
        saveStaffAttendance(branchId, '2026-11-29', [{ staffId, status: 'present' }], managerId),
        { code: 'INVALID_BRANCH_STAFF', statusCode: 400 },
    );
    assert.equal(writeAttempted, false);
});

test('attendance saves branch, date, status, and recorder in one upsert transaction', async (t) => {
    let rowsWritten;
    let transactionUsed = false;
    t.mock.method(User, 'findAll', async (options) => {
        assert.equal(options.where.branchId, branchId);
        assert.equal(options.where.isActive, true);
        return [{ id: staffId, firstName: 'Alex', lastName: 'Lee', role: 'employee' }];
    });
    t.mock.method(database.sequelize, 'transaction', async (callback) => {
        transactionUsed = true;
        return callback({ id: 'attendance-transaction' });
    });
    t.mock.method(StaffAttendanceRecord, 'bulkCreate', async (rows, options) => {
        rowsWritten = rows;
        assert.equal(options.transaction.id, 'attendance-transaction');
        assert.deepEqual(options.updateOnDuplicate, ['status', 'recordedBy', 'updatedAt']);
    });
    t.mock.method(StaffProfile, 'findAll', async () => []);
    t.mock.method(StaffAttendanceRecord, 'findAll', async () => [{
        staffId,
        status: 'absent',
        recordedBy: managerId,
        updatedAt: '2026-11-29T04:00:00.000Z',
    }]);

    const result = await saveStaffAttendance(
        branchId,
        '2026-11-29',
        [{ staffId, status: 'absent' }],
        managerId,
    );

    assert.equal(transactionUsed, true);
    assert.deepEqual(rowsWritten, [{
        branchId,
        staffId,
        attendanceDate: '2026-11-29',
        status: 'absent',
        recordedBy: managerId,
    }]);
    assert.equal(result[0].attendanceStatus, 'absent');
});
