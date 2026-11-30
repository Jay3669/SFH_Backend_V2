import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBranchDailyExpenseRows } from '../src/utils/branchDailyExpenses.js';

test('recurring branch costs apply only on active days using the effective daily rates', () => {
    const rows = buildBranchDailyExpenseRows({
        from: '2026-11-01',
        to: '2026-11-04',
        activityDates: ['2026-10-31', '2026-11-01', '2026-11-03', '2026-11-04'],
        settings: [
            {
                effectiveFrom: '2026-11-01',
                dailyRent: '100.00',
                dailyElectricityBill: '25.00',
                dailyMaintenance: '0.00',
            },
            {
                effectiveFrom: '2026-11-03',
                dailyRent: '120.00',
                dailyElectricityBill: '30.00',
                dailyMaintenance: '5.00',
            },
        ],
    });

    assert.deepEqual(rows.map(({ expenseDate, category, amount }) => [expenseDate, category, amount]), [
        ['2026-11-01', 'Rent', 100],
        ['2026-11-01', 'Electricity bill', 25],
        ['2026-11-03', 'Rent', 120],
        ['2026-11-03', 'Electricity bill', 30],
        ['2026-11-03', 'Maintenance charges', 5],
        ['2026-11-04', 'Rent', 120],
        ['2026-11-04', 'Electricity bill', 30],
        ['2026-11-04', 'Maintenance charges', 5],
    ]);
});
