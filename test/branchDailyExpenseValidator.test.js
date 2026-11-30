import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBranchDailyExpenseInput } from '../src/validators/branchDailyExpenseValidator.js';

test('daily branch expense settings accept non-negative two-decimal amounts', () => {
    assert.deepEqual(validateBranchDailyExpenseInput({
        dailyRent: 125.5,
        dailyElectricityBill: 0,
        dailyMaintenance: 12.34,
    }), {
        value: {
            dailyRent: 125.5,
            dailyElectricityBill: 0,
            dailyMaintenance: 12.34,
        },
    });
});

test('daily branch expense settings reject missing, negative, over-precision, and unknown values', () => {
    const valid = { dailyRent: 1, dailyElectricityBill: 2, dailyMaintenance: 3 };
    assert.match(validateBranchDailyExpenseInput({ ...valid, dailyRent: -1 }).error, /dailyRent/);
    assert.match(validateBranchDailyExpenseInput({ ...valid, dailyRent: 1.001 }).error, /2 decimal places/);
    assert.match(validateBranchDailyExpenseInput({ ...valid, extra: 1 }).error, /Unsupported/);
    assert.match(validateBranchDailyExpenseInput({ dailyRent: 1 }).error, /dailyElectricityBill/);
});
