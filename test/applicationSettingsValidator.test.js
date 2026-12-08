import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_APPLICATION_SETTINGS,
    validateApplicationSettingsInput,
} from '../src/validators/applicationSettingsValidator.js';

const uuid = '3b241101-e2bb-4255-8caf-4136c566a962';

test('application settings validation normalizes the prefix and preserves configured charges', () => {
    const result = validateApplicationSettingsInput({
        ...DEFAULT_APPLICATION_SETTINGS,
        staff: { employeeIdPrefix: 'sfh000' },
        billing: {
            ...DEFAULT_APPLICATION_SETTINGS.billing,
            invoicePrefix: 'sfh-1',
            tax: { enabled: true, rate: 5 },
            additionalCharges: [{
                id: uuid,
                name: 'Service fee',
                enabled: true,
                calculationType: 'percentage',
                amount: 2.5,
            }],
        },
    });

    test('packing charge settings support fixed and custom modes and default legacy settings to fixed', () => {
        const settings = structuredClone(DEFAULT_APPLICATION_SETTINGS);
        settings.billing.packingCharge = { enabled: true, mode: 'custom', amount: 25 };
        assert.deepEqual(
            validateApplicationSettingsInput(settings).value.billing.packingCharge,
            { enabled: true, mode: 'custom', amount: 25 },
        );

        delete settings.billing.packingCharge.mode;
        assert.deepEqual(
            validateApplicationSettingsInput(settings).value.billing.packingCharge,
            { enabled: true, mode: 'fixed', amount: 25 },
        );

        settings.billing.packingCharge.mode = 'percentage';
        assert.match(validateApplicationSettingsInput(settings).error, /packingCharge.mode/);
    });

    assert.equal(result.error, undefined);
    assert.equal(result.value.billing.invoicePrefix, 'SFH-1');
    assert.equal(result.value.staff.employeeIdPrefix, 'SFH000');
    assert.deepEqual(result.value.billing.additionalCharges[0], {
        id: uuid,
        name: 'Service fee',
        enabled: true,
        calculationType: 'percentage',
        amount: 2.5,
    });
});

test('application settings preserve the default employee prefix for older clients and reject invalid prefixes', () => {
    const { staff, ...legacySettings } = DEFAULT_APPLICATION_SETTINGS;
    assert.equal(
        validateApplicationSettingsInput(legacySettings).value.staff.employeeIdPrefix,
        staff.employeeIdPrefix,
    );

    const invalidPrefix = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    invalidPrefix.staff.employeeIdPrefix = '-invalid';
    assert.match(validateApplicationSettingsInput(invalidPrefix).error, /employeeIdPrefix/);
});

test('application settings validation prevents disabling all tenders or splitting with fewer than two', () => {
    const noMethods = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    noMethods.payments.enabledMethods = { cash: false, card: false, upi: false };
    assert.match(validateApplicationSettingsInput(noMethods).error, /At least one payment method/);

    const oneMethod = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    oneMethod.payments.enabledMethods = { cash: true, card: false, upi: false };
    assert.match(validateApplicationSettingsInput(oneMethod).error, /Split payment requires/);
});

test('application settings validation rejects invalid zones and duplicate charge identifiers', () => {
    const invalidZone = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    invalidZone.regional.timeZone = 'Mars/Olympus';
    assert.match(validateApplicationSettingsInput(invalidZone).error, /timeZone/);

    const duplicateCharges = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    duplicateCharges.billing.additionalCharges = [
        { id: uuid, name: 'First', enabled: false, calculationType: 'fixed', amount: 1 },
        { id: uuid, name: 'Second', enabled: false, calculationType: 'fixed', amount: 2 },
    ];
    assert.match(validateApplicationSettingsInput(duplicateCharges).error, /ids must be unique/);
});

test('application settings accept every supported regional date and time format', () => {
    const dateFormats = [
        'DD/MM/YYYY',
        'MM/DD/YYYY',
        'YYYY/MM/DD',
        'DD-MM-YYYY',
        'MM-DD-YYYY',
        'YYYY-MM-DD',
        'MMMM D, YYYY',
        'MMM D, YYYY',
        'YYYY, MMM DD',
    ];
    const timeFormats = ['12h', '24h', '12h-seconds', '24h-seconds'];

    for (const dateFormat of dateFormats) {
        const settings = structuredClone(DEFAULT_APPLICATION_SETTINGS);
        settings.regional.dateFormat = dateFormat;
        assert.equal(validateApplicationSettingsInput(settings).value.regional.dateFormat, dateFormat);
    }

    for (const timeFormat of timeFormats) {
        const settings = structuredClone(DEFAULT_APPLICATION_SETTINGS);
        settings.regional.timeFormat = timeFormat;
        assert.equal(validateApplicationSettingsInput(settings).value.regional.timeFormat, timeFormat);
    }

    const invalidDateFormat = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    invalidDateFormat.regional.dateFormat = 'DD.MM.YYYY';
    assert.match(validateApplicationSettingsInput(invalidDateFormat).error, /dateFormat/);

    const invalidTimeFormat = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    invalidTimeFormat.regional.timeFormat = '12h-with-seconds';
    assert.match(validateApplicationSettingsInput(invalidTimeFormat).error, /timeFormat/);
});

test('application settings reject retired settings fields', () => {
    const retiredSettings = {
        ...structuredClone(DEFAULT_APPLICATION_SETTINGS),
        profitSharing: {},
    };
    assert.match(validateApplicationSettingsInput(retiredSettings).error, /Unsupported settings field: profitSharing/);
});
