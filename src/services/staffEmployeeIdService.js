import { StaffProfile } from '../models/staffProfile.model.js';
import {
    ApplicationSettingsError,
    getApplicationSettingsRecord,
} from './applicationSettingsService.js';

const MAX_BIGINT = 9223372036854775807n;

const getEmployeeIdPrefix = (settings) => {
    const prefix = settings?.staff?.employeeIdPrefix;
    if (typeof prefix !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,29}$/.test(prefix.trim())) {
        throw new ApplicationSettingsError(
            503,
            'Employee ID prefix is missing or invalid. Configure it in Application Settings.',
            'EMPLOYEE_ID_PREFIX_INVALID',
        );
    }
    return prefix.trim().toUpperCase();
};

const findAvailableEmployeeId = async (prefix, initialNumber, transaction) => {
    let number = BigInt(initialNumber);
    for (;;) {
        if (number < 1n || number >= MAX_BIGINT) {
            throw new ApplicationSettingsError(
                503,
                'The employee ID sequence is invalid or exhausted.',
                'EMPLOYEE_ID_SEQUENCE_INVALID',
            );
        }
        const employeeId = `${prefix}${number}`;
        if (employeeId.length > 40) {
            throw new ApplicationSettingsError(
                503,
                'The configured employee ID prefix is too long for the current sequence.',
                'EMPLOYEE_ID_PREFIX_TOO_LONG',
            );
        }
        const existing = await StaffProfile.findOne({
            where: { employeeId },
            attributes: ['id'],
            transaction,
        });
        if (!existing) return { employeeId, number };
        number += 1n;
    }
};

export const getNextStaffEmployeeId = async () => {
    const settings = await getApplicationSettingsRecord();
    const prefix = getEmployeeIdPrefix(settings.settings);
    const { employeeId } = await findAvailableEmployeeId(
        prefix,
        settings.nextEmployeeNumber,
    );
    return { employeeId };
};

export const assignNextStaffEmployeeId = async (transaction) => {
    const settings = await getApplicationSettingsRecord({
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    const prefix = getEmployeeIdPrefix(settings.settings);
    const { employeeId, number } = await findAvailableEmployeeId(
        prefix,
        settings.nextEmployeeNumber,
        transaction,
    );
    await settings.update({
        nextEmployeeNumber: (number + 1n).toString(),
    }, { transaction });
    return employeeId;
};
