import database, { schema } from '../config/db.js';
import { QueryTypes } from 'sequelize';
import ApplicationSettings from '../models/applicationSettings.model.js';
import {
    DEFAULT_APPLICATION_SETTINGS,
    validateApplicationSettingsInput,
} from '../validators/applicationSettingsValidator.js';

export class ApplicationSettingsError extends Error {
    constructor(statusCode, message, code = 'SETTINGS_ERROR') {
        super(message);
        this.name = 'ApplicationSettingsError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const normalizeSettings = (settings) => {
    return {
        billing: {
            ...settings?.billing,
            packingCharge: {
                ...DEFAULT_APPLICATION_SETTINGS.billing.packingCharge,
                ...settings?.billing?.packingCharge,
            },
        },
        payments: settings?.payments,
        regional: {
            ...DEFAULT_APPLICATION_SETTINGS.regional,
            ...settings?.regional,
        },
        staff: {
            ...DEFAULT_APPLICATION_SETTINGS.staff,
            ...settings?.staff,
        },
    };
};

export const getApplicationSettingsRecord = async (options = {}) => {
    const record = await ApplicationSettings.findByPk(1, options);
    if (!record) {
        throw new ApplicationSettingsError(
            503,
            'Application settings are not initialized. Apply migration 011 before serving requests.',
            'SETTINGS_NOT_INITIALIZED',
        );
    }
    return record;
};

export const getApplicationSettings = async () => {
    const record = await getApplicationSettingsRecord();
    return {
        settings: normalizeSettings(record.settings),
        nextInvoiceNumber: String(record.nextInvoiceNumber),
        settingsUpdatedAt: record.updatedAt.toISOString(),
    };
};

export const updateApplicationSettings = async (body, actorUserId) => {
    return database.sequelize.transaction(async (transaction) => {
        const record = await getApplicationSettingsRecord({
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        let validationBody = body;
        if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
            const previousSettings = normalizeSettings(record.settings);
            validationBody = {
                ...body,
                ...(!Object.hasOwn(body, 'staff') ? { staff: previousSettings.staff } : {}),
            };
        }
        const result = validateApplicationSettingsInput(validationBody);
        if (result.error) {
            throw new ApplicationSettingsError(400, result.error, 'VALIDATION_ERROR');
        }
        await record.update(
            { settings: result.value, updatedBy: actorUserId },
            { transaction },
        );
        return {
            settings: normalizeSettings(record.settings),
            nextInvoiceNumber: String(record.nextInvoiceNumber),
            settingsUpdatedAt: record.updatedAt.toISOString(),
        };
    });
};

export const ensureApplicationSettingsInitialized = async () =>
    database.sequelize.transaction(async (transaction) => {
        await database.sequelize.query(
            `ALTER TABLE "${schema}"."application_settings" ` +
                'ADD COLUMN IF NOT EXISTS "nextEmployeeNumber" bigint NOT NULL DEFAULT 1',
            { transaction },
        );
        await ApplicationSettings.findOrCreate({
            where: { id: 1 },
            defaults: {
                id: 1,
                settings: DEFAULT_APPLICATION_SETTINGS,
                nextInvoiceNumber: 1,
                nextEmployeeNumber: 1,
            },
            transaction,
        });
        const record = await getApplicationSettingsRecord({
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        const settings = record.settings || {};
        const employeePrefix = settings.staff?.employeeIdPrefix === undefined
            ? DEFAULT_APPLICATION_SETTINGS.staff.employeeIdPrefix
            : settings.staff.employeeIdPrefix;
        const invoicePrefix = settings.billing?.invoicePrefix ?? DEFAULT_APPLICATION_SETTINGS.billing.invoicePrefix;
        if (typeof invoicePrefix !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,11}$/.test(invoicePrefix)) {
            throw new ApplicationSettingsError(
                503,
                'Invoice prefix configuration is invalid. Configure it in Application Settings.',
                'INVOICE_PREFIX_INVALID',
            );
        }

        const [employeeSequence] = await database.sequelize.query(
            `SELECT COALESCE(MAX(substring("employeeId" FROM '([0-9]+)$')::numeric), 0)::text AS "maximumSuffix" ` +
                `FROM "${schema}"."staff_profiles" WHERE "employeeId" ~ '[0-9]+$'`,
            { type: QueryTypes.SELECT, transaction },
        );
        const [invoiceSequence] = await database.sequelize.query(
            `SELECT COALESCE(MAX((regexp_match("reference", '^' || $1 || '-([0-9]+)$'))[1]::numeric), 0)::text AS "maximumSuffix" ` +
                `FROM "${schema}"."production_sales" ` +
                `WHERE "reference" ~ ('^' || $1 || '-[0-9]+$')`,
            { bind: [invoicePrefix], type: QueryTypes.SELECT, transaction },
        );
        const maximumBigint = 9223372036854775807n;
        const nextEmployeeNumber = BigInt(employeeSequence.maximumSuffix) + 1n;
        const nextInvoiceNumber = BigInt(invoiceSequence.maximumSuffix) + 1n;
        if (nextEmployeeNumber >= maximumBigint || nextInvoiceNumber >= maximumBigint) {
            throw new ApplicationSettingsError(
                503,
                'An existing employee or invoice sequence exceeds bigint capacity.',
                'APPLICATION_SEQUENCE_EXHAUSTED',
            );
        }
        const changes = {};
        if (!settings.staff || settings.staff.employeeIdPrefix === undefined) {
            changes.settings = {
                ...settings,
                staff: { ...settings.staff, employeeIdPrefix: employeePrefix },
            };
        }
        if (BigInt(record.nextEmployeeNumber) < nextEmployeeNumber) {
            changes.nextEmployeeNumber = nextEmployeeNumber.toString();
        }
        if (BigInt(record.nextInvoiceNumber) < nextInvoiceNumber) {
            changes.nextInvoiceNumber = nextInvoiceNumber.toString();
        }
        if (Object.keys(changes).length > 0) await record.update(changes, { transaction });
    });
