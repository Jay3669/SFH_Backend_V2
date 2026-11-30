import test from 'node:test';
import assert from 'node:assert/strict';
import database from '../src/config/db.js';
import ApplicationSettings from '../src/models/applicationSettings.model.js';
import {
    ensureApplicationSettingsInitialized,
    getApplicationSettings,
} from '../src/services/applicationSettingsService.js';

test('local database initialization creates defaults and advances counters past existing records', async (t) => {
    const transaction = { LOCK: { UPDATE: 'UPDATE' } };
    const record = {
        settings: { billing: { invoicePrefix: 'POS' } },
        nextEmployeeNumber: '1',
        nextInvoiceNumber: '1',
        async update(changes, options) {
            assert.equal(options.transaction, transaction);
            Object.assign(this, changes);
        },
    };
    t.mock.method(database.sequelize, 'transaction', async (callback) => callback(transaction));
    t.mock.method(database.sequelize, 'query', async (sql, options) => {
        assert.equal(options.transaction, transaction);
        if (sql.startsWith('ALTER TABLE')) return [];
        if (sql.includes('"staff_profiles"')) return [{ maximumSuffix: '4' }];
        if (sql.includes('"production_sales"')) return [{ maximumSuffix: '11' }];
        assert.fail(`Unexpected initialization query: ${sql}`);
    });
    t.mock.method(ApplicationSettings, 'findOrCreate', async (options) => {
        assert.equal(options.where.id, 1);
        assert.equal(options.transaction, transaction);
        assert.equal(options.defaults.settings.staff.employeeIdPrefix, 'SFH000');
        return [record, false];
    });
    t.mock.method(ApplicationSettings, 'findByPk', async (id, options) => {
        assert.equal(id, 1);
        assert.equal(options.lock, 'UPDATE');
        return record;
    });

    await ensureApplicationSettingsInitialized();

    assert.equal(record.settings.staff.employeeIdPrefix, 'SFH000');
    assert.equal(record.nextEmployeeNumber, '5');
    assert.equal(record.nextInvoiceNumber, '12');
});

test('settings reads omit retired settings from older stored records', async (t) => {
    t.mock.method(ApplicationSettings, 'findByPk', async () => ({
        settings: { profitSharing: { maxAllocationPercentage: 20 } },
        nextInvoiceNumber: '1',
        updatedAt: new Date('2026-11-28T00:00:00.000Z'),
    }));

    const response = await getApplicationSettings();
    assert.equal(Object.hasOwn(response.settings, 'profitSharing'), false);
    assert.deepEqual(response.settings.staff, { employeeIdPrefix: 'SFH000' });
    assert.deepEqual(response.settings.billing.packingCharge, {
        enabled: false,
        mode: 'fixed',
        amount: 0,
    });
});
