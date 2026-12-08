import test from 'node:test';
import assert from 'node:assert/strict';
import CashDrawer from '../src/models/cashDrawer.model.js';
import ExpensePayment from '../src/models/expensePayment.model.js';
import ProductionCarryForward from '../src/models/productionCarryForward.model.js';
import ProductionDay from '../src/models/productionDay.model.js';
import {
    OperatingExpense,
    ProductionDayItem,
    ProductionRecord,
    ProductionSale,
} from '../src/models/production.model.js';
import ProductionSaleCorrection from '../src/models/productionSaleCorrection.model.js';
import { StockMovement } from '../src/models/stock.model.js';
import { getFinancialReport } from '../src/services/productionService.js';
import { runWithBranchContext } from '../src/utils/branchContext.js';

test('financial report includes approved manual expenses and separates cash outflow', async (t) => {
    const branchId = '8a09f7d8-3d74-4c85-901f-e67c64377d42';
    const expense = {
        id: 'b6f04cae-d838-4eb6-8d0d-b11de36b8cd7',
        expenseDate: '2026-11-01',
        amount: '50.00',
        approvalStatus: 'approved',
        toJSON() {
            return { id: this.id, expenseDate: this.expenseDate, amount: this.amount };
        },
    };
    t.mock.method(ProductionRecord, 'findAll', async () => []);
    t.mock.method(ProductionSale, 'findAll', async () => []);
    t.mock.method(ProductionSaleCorrection, 'findAll', async () => []);
    t.mock.method(ProductionDayItem, 'findAll', async () => []);
    t.mock.method(ProductionDay, 'findAll', async () => []);
    t.mock.method(ProductionCarryForward, 'findAll', async () => []);
    t.mock.method(OperatingExpense, 'findAll', async (options) => {
        assert.equal(options.where.approvalStatus, 'approved');
        return [expense];
    });
    t.mock.method(ExpensePayment, 'findAll', async (options) => {
        if (options.where.expenseId) return [{ expenseId: expense.id, amount: '20.00' }];
        return [{ amount: '10.00', paymentMethod: 'cash' }];
    });
    t.mock.method(StockMovement, 'findAll', async () => []);
    t.mock.method(CashDrawer, 'findAll', async () => [{
        business_date: '2026-11-01',
        actual_cash: '2250.00',
        expected_cash: '2250.00',
        status: 'verified',
    }]);

    const report = await runWithBranchContext(branchId, () => getFinancialReport({
        from: '2026-11-01',
        to: '2026-11-01',
    }));

    assert.equal(report.summary.operatingExpenses, 50);
    assert.equal(report.summary.expensePaidAmount, 20);
    assert.equal(report.summary.expenseOutstandingAmount, 30);
    assert.equal(report.summary.expenseCashOutflow, 10);
    assert.equal(report.summary.netProfit, -50);
    assert.equal(report.summary.closingBalance, 2250);
    assert.deepEqual(report.daily.map(({ date, operatingExpenses, netProfit }) => [
        date,
        operatingExpenses,
        netProfit,
    ]), [['2026-11-01', 50, -50]]);
    assert.equal(report.expenses.length, 1);
});

test('financial report separates unsettled bill correction payments and refunds', async (t) => {
    const branchId = '8a09f7d8-3d74-4c85-901f-e67c64377d42';
    const sale = {
        id: 'b6f04cae-d838-4eb6-8d0d-b11de36b8cd7',
        productionDate: '2026-11-01',
        totalAmount: '110.00',
        paymentMethod: 'cash',
        paymentBreakdown: { cash: 110 },
        paymentStatus: 'completed',
        discountAmount: '0.00',
        taxAmount: '0.00',
        items: [{
            productionRecordId: 'b6f04cae-d838-4eb6-8d0d-b11de36b8cd8',
            menuItemId: 'b6f04cae-d838-4eb6-8d0d-b11de36b8cd9',
            menuItemName: 'Meal',
            quantity: '1.000',
            totalPrice: '110.00',
            costPerPlate: '0.00',
        }],
    };
    const originalSnapshot = {
        totalAmount: 100,
        paymentMethod: 'cash',
        paymentBreakdown: { cash: 100 },
        paymentStatus: 'completed',
    };
    t.mock.method(ProductionRecord, 'findAll', async () => []);
    t.mock.method(ProductionSale, 'findAll', async () => [sale]);
    t.mock.method(ProductionSaleCorrection, 'findAll', async () => [{
        saleId: sale.id,
        originalSnapshot,
    }]);
    t.mock.method(ProductionDayItem, 'findAll', async () => []);
    t.mock.method(ProductionDay, 'findAll', async () => []);
    t.mock.method(ProductionCarryForward, 'findAll', async () => []);
    t.mock.method(OperatingExpense, 'findAll', async () => []);
    t.mock.method(ExpensePayment, 'findAll', async () => []);
    t.mock.method(StockMovement, 'findAll', async () => []);
    t.mock.method(CashDrawer, 'findAll', async () => []);

    const reportForCurrentTotal = () => runWithBranchContext(branchId, () => getFinancialReport({
        from: '2026-11-01',
        to: '2026-11-01',
    }));

    const additionalPayment = await reportForCurrentTotal();
    assert.equal(additionalPayment.summary.paymentsReceived, 100);
    assert.equal(additionalPayment.summary.paymentsPending, 10);
    assert.equal(additionalPayment.summary.refundsPending, 0);
    assert.equal(additionalPayment.summary.cashTransactions, 100);

    sale.totalAmount = '90.00';
    sale.items[0].totalPrice = '90.00';
    const refund = await reportForCurrentTotal();
    assert.equal(refund.summary.paymentsReceived, 100);
    assert.equal(refund.summary.paymentsPending, 0);
    assert.equal(refund.summary.refundsPending, 10);
    assert.equal(refund.summary.cashTransactions, 100);
});
