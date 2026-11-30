import test from 'node:test';
import assert from 'node:assert/strict';
import database from '../src/config/database.js';
import {
    ProductionDay,
    ProductionSale,
    ProductionSaleCorrection,
    ProductionSaleItem,
    CashDrawer,
    CashDrawerTransaction,
    CashDrawerDenomination,
    CashDrawerHandover,
    CashDrawerAdjustment,
} from '../src/models/index.js';
import {
    applyAdminBillCorrection,
    createBillCorrectionRequest,
    decideBillCorrection,
    settleBillCorrection,
} from '../src/services/productionSaleCorrectionService.js';
import { runWithBranchContext } from '../src/utils/branchContext.js';
import { getCashDrawerSession } from '../src/services/cashDrawerService.js';
import {
    validateCreateBillCorrectionInput,
    validateListProductionSalesQuery,
} from '../src/validators/productionSaleCorrectionValidator.js';

const branchId = 'a6aeb600-00c4-4f39-9b29-90e812c02885';
const adminId = 'a6aeb600-00c4-4f39-9b29-90e812c02887';
const managerId = 'a6aeb600-00c4-4f39-9b29-90e812c02888';
const saleId = 'a6aeb600-00c4-4f39-9b29-90e812c02889';
const menuItemId = 'a6aeb600-00c4-4f39-9b29-90e812c02890';

const transaction = { LOCK: { UPDATE: 'UPDATE' } };
const saleData = () => ({
    id: saleId,
    reference: 'INV-100',
    productionDate: '2026-11-29',
    orderType: 'dine_in',
    subtotal: '100.00',
    discountAmount: '0.00',
    taxRate: '0.00',
    taxAmount: '0.00',
    packingCharge: '0.00',
    additionalCharges: [],
    totalAmount: '100.00',
    paymentMethod: 'cash',
    paymentBreakdown: { cash: 100 },
    cashReceived: '100.00',
    changeGiven: '0.00',
    paymentStatus: 'completed',
    items: [{
        id: 'a6aeb600-00c4-4f39-9b29-90e812c02891',
        saleId,
        productionRecordId: 'a6aeb600-00c4-4f39-9b29-90e812c02892',
        menuItemId,
        menuItemName: 'Meal',
        quantity: '1.000',
        unitPrice: '100.00',
        costPerPlate: '20.00',
        discountAmount: '0.00',
        totalPrice: '100.00',
    }],
});

function transactionMock(t) {
    t.mock.method(database.sequelize, 'transaction', async (callback) => callback(transaction));
}

test('Admin bill edits record tender differences when the corrected total changes', async (t) => {
    transactionMock(t);
    const data = saleData();
    const sale = {
        ...data,
        toJSON: () => ({ ...data, items: data.items }),
        update: async (changes) => Object.assign(data, changes),
    };
    sale.toJSON = () => ({ ...data, items: data.items });
    t.mock.method(ProductionSale, 'findByPk', async () => sale);
    t.mock.method(ProductionSaleCorrection, 'findOne', async () => null);
    let correction;
    t.mock.method(ProductionSaleCorrection, 'create', async (values) => {
        correction = values;
        return { ...values, toJSON: () => values };
    });
    t.mock.method(ProductionSaleItem, 'destroy', async () => {
        assert.fail('A discount-only correction must not rewrite item allocation.');
    });

    const result = await runWithBranchContext(branchId, () => applyAdminBillCorrection(
        saleId,
        { reason: 'Correct discount', changes: { discountAmount: 10 } },
        adminId,
    ));

    assert.equal(result.bill.totalAmount, 90);
    assert.deepEqual(result.bill.paymentBreakdown, { cash: 90 });
    assert.deepEqual(correction.paymentChanges, [{ method: 'cash', amount: -10 }]);
    assert.equal(correction.settlementStatus, 'pending');
});

test('Admin cannot bypass a pending Manager request with a direct edit', async (t) => {
    transactionMock(t);
    const sale = {
        ...saleData(),
        toJSON: () => saleData(),
    };
    t.mock.method(ProductionSale, 'findByPk', async () => sale);
    t.mock.method(ProductionSaleCorrection, 'findOne', async () => ({ id: 'pending-correction' }));

    await assert.rejects(
        runWithBranchContext(branchId, () => applyAdminBillCorrection(
            saleId,
            { reason: 'Correct discount', changes: { discountAmount: 10 } },
            adminId,
        )),
        { statusCode: 409, code: 'REQUEST_ALREADY_PENDING' },
    );
});

test('Admin cannot apply another correction before settling the previous payment adjustment', async (t) => {
    transactionMock(t);
    t.mock.method(ProductionSale, 'findByPk', async () => ({
        ...saleData(),
        toJSON: () => saleData(),
    }));
    t.mock.method(ProductionSaleCorrection, 'findOne', async ({ where }) =>
        where.status === 'approved' ? { id: 'unsettled-correction' } : null,
    );
    t.mock.method(ProductionSaleCorrection, 'create', async () => {
        assert.fail('A new correction must not be created before settling the previous adjustment.');
    });

    await assert.rejects(
        runWithBranchContext(branchId, () => applyAdminBillCorrection(
            saleId,
            { reason: 'Correct discount', changes: { discountAmount: 10 } },
            adminId,
        )),
        { statusCode: 409, code: 'SETTLEMENT_PENDING' },
    );
});

test('Admin can revise a Manager proposal before approving it', async (t) => {
    transactionMock(t);
    const data = saleData();
    const sale = {
        ...data,
        toJSON: () => ({ ...data, items: data.items }),
        update: async (changes) => Object.assign(data, changes),
    };
    const correctionData = {
        id: 'a6aeb600-00c4-4f39-9b29-90e812c02893',
        saleId,
        status: 'pending',
        requestedChanges: { discountAmount: 5 },
        paymentChanges: [],
        update: async (changes) => Object.assign(correctionData, changes),
        toJSON: () => ({ ...correctionData }),
    };
    t.mock.method(ProductionSaleCorrection, 'findByPk', async () => correctionData);
    t.mock.method(ProductionSaleCorrection, 'findOne', async () => null);
    t.mock.method(ProductionSale, 'findByPk', async () => sale);
    t.mock.method(ProductionSaleItem, 'destroy', async () => {
        assert.fail('A discount correction must not rewrite item allocation.');
    });

    const result = await runWithBranchContext(branchId, () => decideBillCorrection(
        correctionData.id,
        { decision: 'approve', changes: { discountAmount: 10 } },
        adminId,
    ));

    assert.equal(result.status, 'approved');
    assert.equal(result.appliedChanges.discountAmount, 10);
    assert.deepEqual(result.paymentChanges, [{ method: 'cash', amount: -10 }]);
});

test('Manager duplicate correction requests are rejected before creating another request', async (t) => {
    transactionMock(t);
    const sale = {
        ...saleData(),
        toJSON: () => saleData(),
    };
    t.mock.method(ProductionSale, 'findByPk', async () => sale);
    t.mock.method(ProductionSaleCorrection, 'findOne', async () => ({ id: 'pending-correction' }));
    t.mock.method(ProductionSaleCorrection, 'create', async () => {
        assert.fail('A duplicate pending correction must not be created.');
    });

    await assert.rejects(
        runWithBranchContext(branchId, () => createBillCorrectionRequest(
            saleId,
            { reason: 'Wrong payment amount', changes: { paymentMethod: 'card' } },
            managerId,
        )),
        { statusCode: 409, code: 'REQUEST_ALREADY_PENDING' },
    );
});

test('Item corrections are blocked after the production day closes', async (t) => {
    transactionMock(t);
    const data = saleData();
    const sale = {
        ...data,
        toJSON: () => ({ ...data, items: data.items }),
        update: async (changes) => Object.assign(data, changes),
    };
    t.mock.method(ProductionSale, 'findByPk', async () => sale);
    t.mock.method(ProductionDay, 'findOne', async () => ({ isClosed: true }));
    t.mock.method(ProductionSaleCorrection, 'findOne', async () => null);
    t.mock.method(ProductionSaleItem, 'destroy', async () => {
        assert.fail('Closed-day items must not be changed.');
    });

    test('cash payment adjustments are recorded in an open, confirmed drawer', async (t) => {
        transactionMock(t);
        const correctionData = {
            id: 'a6aeb600-00c4-4f39-9b29-90e812c02894',
            saleId,
            status: 'approved',
            settlementStatus: 'pending',
            paymentChanges: [{ method: 'cash', amount: -10 }],
            update: async (changes) => Object.assign(correctionData, changes),
            toJSON: () => ({ ...correctionData }),
        };
        t.mock.method(ProductionSaleCorrection, 'findByPk', async () => correctionData);
        t.mock.method(CashDrawer, 'findOne', async () => ({
            id: 'a6aeb600-00c4-4f39-9b29-90e812c02895',
            branchId,
            openingConfirmedAt: new Date(),
        }));
        t.mock.method(CashDrawerTransaction, 'findAll', async () => [{
            transactionType: 'opening_float',
            amount: '100.00',
        }]);
        let ledgerEntry;
        t.mock.method(CashDrawerTransaction, 'create', async (values) => {
            ledgerEntry = values;
            return values;
        });

        await runWithBranchContext(branchId, () => settleBillCorrection(
            correctionData.id,
            { settlementDate: '2026-11-29', note: 'Refund paid in cash' },
            adminId,
        ));

        assert.equal(ledgerEntry.transactionType, 'sale_correction_out');
        assert.equal(ledgerEntry.amount, 10);
        assert.equal(correctionData.settlementStatus, 'settled');
    });

    test('cash drawer expected balance includes bill correction inflows and outflows', async (t) => {
        const drawer = {
            id: 'a6aeb600-00c4-4f39-9b29-90e812c02895',
            actual_cash: null,
            expected_cash: null,
            toJSON: () => ({ id: drawer.id }),
        };
        t.mock.method(CashDrawer, 'findOne', async () => drawer);
        t.mock.method(CashDrawerTransaction, 'findAll', async () => [
            { transactionType: 'opening_float', amount: '100.00' },
            { transactionType: 'sale_correction_in', amount: '20.00' },
            { transactionType: 'sale_correction_out', amount: '5.00' },
        ]);
        t.mock.method(CashDrawerDenomination, 'findAll', async () => []);
        t.mock.method(CashDrawerHandover, 'findAll', async () => []);
        t.mock.method(CashDrawerAdjustment, 'findAll', async () => []);

        const result = await runWithBranchContext(branchId, () => getCashDrawerSession({
            businessDate: '2026-11-29',
        }));

        assert.equal(result.summary.expectedDrawerCash, 115);
        assert.equal(result.summary.saleCorrectionsIn, 20);
        assert.equal(result.summary.saleCorrectionsOut, 5);
    });

    await assert.rejects(
        runWithBranchContext(branchId, () => applyAdminBillCorrection(
            saleId,
            { reason: 'Correct item count', changes: { items: [{ menuItemId, quantity: 2 }] } },
            adminId,
        )),
        { statusCode: 409, code: 'PRODUCTION_DAY_CLOSED' },
    );
});

test('correction validation supports item removal but rejects empty or zero-item bills', () => {
    assert.deepEqual(validateCreateBillCorrectionInput({
        reason: 'Remove an item',
        changes: { items: [{ menuItemId, quantity: 0 }, { menuItemId: saleId, quantity: 1 }] },
    }).value.changes.items.map((item) => item.quantity), [0, 1]);
    assert.match(validateCreateBillCorrectionInput({
        reason: 'Remove every item',
        changes: { items: [{ menuItemId, quantity: 0 }] },
    }).error, /Keep at least one item/);
    assert.match(validateCreateBillCorrectionInput({
        reason: 'Remove every item',
        changes: { items: [] },
    }).error, /from 1 to 50/);
});

test('bill correction indexes use physical database column names', () => {
    const indexes = ProductionSaleCorrection.options.indexes;
    const saleIndex = indexes.find(({ name }) => name === 'production_sale_corrections_sale_created_idx');
    assert.deepEqual(saleIndex.fields, ['sale_id', 'createdAt']);
});

test('bill history query requires a bounded, valid date range', () => {
    assert.equal(validateListProductionSalesQuery({
        from: '2026-02-29',
        to: '2026-03-01',
    }).error, 'from and to must be valid dates with from no later than to.');
    assert.equal(validateListProductionSalesQuery({
        from: '2025-01-01',
        to: '2026-01-03',
    }).error, 'Bill history date ranges cannot exceed 367 days.');
});
