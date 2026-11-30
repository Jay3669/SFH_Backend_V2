import test from 'node:test';
import assert from 'node:assert/strict';
import ApplicationSettings from '../src/models/applicationSettings.model.js';
import { StaffProfile } from '../src/models/staffProfile.model.js';
import {
    assignNextStaffEmployeeId,
    getNextStaffEmployeeId,
} from '../src/services/staffEmployeeIdService.js';

const setupMocks = (t, { prefix = 'SFH000', nextEmployeeNumber = '1', existingIds = [] } = {}) => {
    const existing = new Set(existingIds);
    const record = {
        settings: { staff: { employeeIdPrefix: prefix } },
        nextEmployeeNumber,
        async update(changes, options) {
            assert.equal(options.transaction, transaction);
            this.nextEmployeeNumber = changes.nextEmployeeNumber;
        },
    };
    const transaction = { LOCK: { UPDATE: 'UPDATE' } };
    let settingsOptions;
    t.mock.method(ApplicationSettings, 'findByPk', async (id, options) => {
        assert.equal(id, 1);
        settingsOptions = options;
        return record;
    });
    t.mock.method(StaffProfile, 'findOne', async ({ where }) => (
        existing.has(where.employeeId) ? { id: 'existing-profile' } : null
    ));
    return { record, transaction, getSettingsOptions: () => settingsOptions };
};

test('previews and allocates consecutive IDs while skipping already assigned values', async (t) => {
    const { record, transaction, getSettingsOptions } = setupMocks(t, {
        existingIds: ['SFH0001'],
    });

    assert.deepEqual(await getNextStaffEmployeeId(), { employeeId: 'SFH0002' });
    assert.equal(record.nextEmployeeNumber, '1');

    assert.equal(await assignNextStaffEmployeeId(transaction), 'SFH0002');
    assert.equal(record.nextEmployeeNumber, '3');
    assert.equal(getSettingsOptions().lock, 'UPDATE');

    assert.equal(await assignNextStaffEmployeeId(transaction), 'SFH0003');
    assert.equal(record.nextEmployeeNumber, '4');
});

test('employee ID prefix changes are reflected in preview without resetting sequence', async (t) => {
    const { record } = setupMocks(t, {
        prefix: 'NEW-',
        nextEmployeeNumber: '12',
    });

    assert.deepEqual(await getNextStaffEmployeeId(), { employeeId: 'NEW-12' });
    assert.equal(record.nextEmployeeNumber, '12');
});

test('simultaneous allocations serialize on the settings row', async (t) => {
    let lockQueue = Promise.resolve();
    const releases = new Map();
    const record = {
        settings: { staff: { employeeIdPrefix: 'SFH000' } },
        nextEmployeeNumber: '1',
        async update(changes) {
            this.nextEmployeeNumber = changes.nextEmployeeNumber;
        },
    };
    t.mock.method(ApplicationSettings, 'findByPk', async (_id, options) => {
        assert.equal(options.lock, 'UPDATE');
        const previous = lockQueue;
        let release;
        lockQueue = new Promise((resolve) => { release = resolve; });
        await previous;
        releases.set(options.transaction, release);
        return record;
    });
    t.mock.method(StaffProfile, 'findOne', async () => null);

    const allocate = async () => {
        const transaction = { LOCK: { UPDATE: 'UPDATE' } };
        try {
            return await assignNextStaffEmployeeId(transaction);
        } finally {
            releases.get(transaction)();
        }
    };

    assert.deepEqual(
        await Promise.all([allocate(), allocate(), allocate()]),
        ['SFH0001', 'SFH0002', 'SFH0003'],
    );
    assert.equal(record.nextEmployeeNumber, '4');
});

test('missing employee ID prefix configuration is surfaced instead of generating an ID', async (t) => {
    const { record } = setupMocks(t);
    record.settings.staff.employeeIdPrefix = '';

    await assert.rejects(getNextStaffEmployeeId(), {
        name: 'ApplicationSettingsError',
        code: 'EMPLOYEE_ID_PREFIX_INVALID',
    });
});
