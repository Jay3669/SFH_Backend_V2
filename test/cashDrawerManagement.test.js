import test from 'node:test';
import assert from 'node:assert/strict';
import database from '../src/config/database.js';
import CashDrawer from '../src/models/cashDrawer.model.js';
import CashDrawerTransaction from '../src/models/cashDrawerTransaction.model.js';
import { recordPosCashTender } from '../src/services/cashDrawerService.js';
import { runWithBranchContext } from '../src/utils/branchContext.js';
import {
    validateCashDrawerCloseInput,
    validateOpenCashDrawerInput,
} from '../src/validators/cashDrawerValidator.js';
import { validateProductionSaleInput } from '../src/validators/productionValidator.js';

const branchId = 'a6aeb600-00c4-4f39-9b29-90e812c02885';
const cashierId = 'a6aeb600-00c4-4f39-9b29-90e812c02887';
const saleId = 'a6aeb600-00c4-4f39-9b29-90e812c02889';

function transactionMock(t) {
    t.mock.method(database.sequelize, 'transaction', async (callback) => callback({
        LOCK: { UPDATE: 'UPDATE' },
    }));
}

test('opening float requires matching, supported denomination counts and a separate receiver', () => {
    const valid = validateOpenCashDrawerInput({
        businessDate: '2026-11-29',
        openingAmount: 2000,
        receiverUserId: cashierId,
        denominations: [
            { denomination: 500, quantity: 3 },
            { denomination: 200, quantity: 2 },
            { denomination: 100, quantity: 1 },
        ],
    });
    assert.equal(valid.value.openingAmount, 2000);
    assert.match(validateOpenCashDrawerInput({
        businessDate: '2026-11-29',
        openingAmount: 2000,
        receiverUserId: cashierId,
        denominations: [{ denomination: 500, quantity: 2 }],
    }).error, /add up/);
});

test('cash closing must allocate the full counted drawer between float return and sales handover', () => {
    const body = {
        denominations: [{ denomination: 500, quantity: 4 }, { denomination: 200, quantity: 2 }],
        floatReturnAmount: 2000,
        floatReceiverUserId: cashierId,
        salesHandoverAmount: 400,
        salesReceiverUserId: saleId,
    };
    assert.equal(validateCashDrawerCloseInput(body).value.actualCash, 2400);
    assert.match(validateCashDrawerCloseInput({ ...body, salesHandoverAmount: 399 }).error, /must equal/);
});

test('POS cash tender accepts physical cash received above the bill amount', () => {
    const valid = validateProductionSaleInput({
        productionDate: '2026-11-29',
        idempotencyKey: 'cash-change-test',
        paymentMethod: 'cash',
        items: [{ menuItemId: saleId, quantity: 1 }],
        discountAmount: 0,
        cashReceived: 500,
    });
    assert.equal(valid.value.cashReceived, 500);

    const invalid = validateProductionSaleInput({
        productionDate: '2026-11-29',
        idempotencyKey: 'cash-change-test',
        paymentMethod: 'upi',
        items: [{ menuItemId: saleId, quantity: 1 }],
        discountAmount: 0,
        cashReceived: 500,
    });
    assert.match(invalid.error, /only allowed/);
});

test('POS records full cash received and change as linked drawer transactions', async (t) => {
    transactionMock(t);
    t.mock.method(CashDrawer, 'findOne', async () => ({
        id: 'a6aeb600-00c4-4f39-9b29-90e812c02890',
        branchId,
        status: 'open',
        openingConfirmedAt: new Date(),
    }));
    t.mock.method(CashDrawerTransaction, 'findAll', async () => [{
        transactionType: 'opening_float',
        amount: '2000.00',
    }]);
    const entries = [];
    t.mock.method(CashDrawerTransaction, 'create', async (values) => {
        entries.push(values);
        return values;
    });

    await runWithBranchContext(branchId, () => recordPosCashTender({
        productionDate: '2026-11-29',
        saleId,
        cashierId,
        cashTenderCents: 10_000n,
        cashReceivedCents: 50_000n,
        changeCents: 40_000n,
        transaction: { LOCK: { UPDATE: 'UPDATE' } },
    }));

    assert.deepEqual(entries.map(({ transactionType, amount, relatedSaleId }) => ({
        transactionType,
        amount,
        relatedSaleId,
    })), [
        { transactionType: 'customer_cash_received', amount: 500, relatedSaleId: saleId },
        { transactionType: 'change_given', amount: 400, relatedSaleId: saleId },
    ]);
});

test('POS cash cannot complete without a confirmed open drawer', async (t) => {
    transactionMock(t);
    t.mock.method(CashDrawer, 'findOne', async () => null);

    await assert.rejects(
        runWithBranchContext(branchId, () => recordPosCashTender({
            productionDate: '2026-11-29',
            saleId,
            cashierId,
            cashTenderCents: 10_000n,
            cashReceivedCents: 10_000n,
            changeCents: 0n,
            transaction: { LOCK: { UPDATE: 'UPDATE' } },
        })),
        { code: 'CASH_DRAWER_NOT_OPEN' },
    );
});
