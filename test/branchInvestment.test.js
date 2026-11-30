import test from 'node:test';
import assert from 'node:assert/strict';
import database from '../src/config/database.js';
import Branch from '../src/models/branch.model.js';
import BranchDailyExpenseSetting from '../src/models/branchDailyExpenseSetting.model.js';
import {
    BranchInvestmentCollection,
    BranchInvestmentSetting,
    OperatingExpense,
    ProductionDay,
    ProductionRecord,
    ProductionSaleItem,
} from '../src/models/index.js';
import { runWithBranchContext } from '../src/utils/branchContext.js';
import {
    confirmBranchInvestmentCollection,
    getBranchInvestmentReport,
    updateBranchInvestmentSettings,
} from '../src/services/branchInvestmentService.js';
import { validateBranchInvestmentSettingsInput } from '../src/validators/branchInvestmentValidator.js';

const branchId = 'a6aeb600-00c4-4f39-9b29-90e812c02885';
const adminId = 'a6aeb600-00c4-4f39-9b29-90e812c02887';
const productionDate = '2026-11-28';

function transactionMock(t) {
    t.mock.method(database.sequelize, 'transaction', async (callback) => callback({
        LOCK: { UPDATE: 'UPDATE' },
    }));
}

function mockDailyProfit(t, dailyExpenseSetting = null) {
    t.mock.method(ProductionRecord, 'findAll', async () => [{ totalProductionCost: '200.00' }]);
    t.mock.method(ProductionSaleItem, 'findAll', async () => [{ totalPrice: '1000.00' }]);
    t.mock.method(OperatingExpense, 'findAll', async () => [{ amount: '100.00' }]);
    t.mock.method(BranchDailyExpenseSetting, 'findOne', async () => dailyExpenseSetting);
}

test('branch investment history builds actor names from existing user name columns', async (t) => {
    const historyRow = {
        toJSON: () => ({
            id: 'collection-id',
            actor: { id: adminId, firstName: 'Branch', lastName: 'Admin' },
        }),
    };
    t.mock.method(BranchInvestmentSetting, 'findOne', async () => ({
        investmentAmount: '1000.00',
        collectionPercentage: '10.00',
    }));
    t.mock.method(BranchInvestmentCollection, 'findAll', async () => []);
    t.mock.method(BranchInvestmentCollection, 'findOne', async () => null);
    t.mock.method(BranchInvestmentCollection, 'findAndCountAll', async (options) => {
        assert.deepEqual(options.include[0].attributes, ['id', 'firstName', 'lastName']);
        return { rows: [historyRow], count: 1 };
    });
    t.mock.method(ProductionDay, 'findOne', async () => null);
    t.mock.method(ProductionRecord, 'findAll', async () => []);
    t.mock.method(ProductionSaleItem, 'findAll', async () => []);
    t.mock.method(OperatingExpense, 'findAll', async () => []);
    t.mock.method(BranchDailyExpenseSetting, 'findOne', async () => null);

    const report = await runWithBranchContext(branchId, () => getBranchInvestmentReport({
        productionDate,
    }));

    assert.equal(report.history[0].actor.name, 'Branch Admin');
});

test('validates branch investment amounts and recovery percentages', () => {
    assert.deepEqual(validateBranchInvestmentSettingsInput({
        investmentAmount: 500000,
        collectionPercentage: 20,
    }), {
        value: { investmentAmount: 500000, collectionPercentage: 20 },
    });
    assert.match(
        validateBranchInvestmentSettingsInput({
            investmentAmount: 500000,
            collectionPercentage: 100.01,
        }).error,
        /collectionPercentage/,
    );
    assert.match(
        validateBranchInvestmentSettingsInput({
            investmentAmount: -1,
            collectionPercentage: 20,
        }).error,
        /investmentAmount/,
    );
});

test('caps Admin-confirmed recovery at the remaining branch investment', async (t) => {
    transactionMock(t);
    mockDailyProfit(t);
    const setting = { investmentAmount: '100.00', collectionPercentage: '20.00' };
    let created;
    t.mock.method(Branch, 'findByPk', async () => ({ id: branchId }));
    t.mock.method(ProductionDay, 'findOne', async () => ({ isClosed: true }));
    t.mock.method(BranchInvestmentCollection, 'findOne', async () => null);
    t.mock.method(BranchInvestmentCollection, 'findAll', async () => [{ collectedAmount: '60.00' }]);
    t.mock.method(BranchInvestmentSetting, 'findOne', async () => setting);
    t.mock.method(BranchInvestmentCollection, 'create', async (values) => {
        created = values;
        return values;
    });

    await runWithBranchContext(branchId, () => confirmBranchInvestmentCollection(
        { productionDate },
        adminId,
    ));

    assert.equal(created.netProfit, 700);
    assert.equal(created.calculatedAmount, 140);
    assert.equal(created.collectedAmount, 40);
    assert.equal(created.pendingBefore, 40);
    assert.equal(created.pendingAfter, 0);
    assert.equal(created.actorUserId, adminId);
});

test('deducts configured daily branch costs before calculating recovery', async (t) => {
    transactionMock(t);
    mockDailyProfit(t, {
        dailyRent: '50.00',
        dailyElectricityBill: '25.00',
        dailyMaintenance: '25.00',
    });
    let created;
    t.mock.method(Branch, 'findByPk', async () => ({ id: branchId }));
    t.mock.method(ProductionDay, 'findOne', async () => ({ isClosed: true }));
    t.mock.method(BranchInvestmentCollection, 'findOne', async () => null);
    t.mock.method(BranchInvestmentCollection, 'findAll', async () => []);
    t.mock.method(BranchInvestmentSetting, 'findOne', async () => ({
        investmentAmount: '1000.00',
        collectionPercentage: '100.00',
    }));
    t.mock.method(BranchInvestmentCollection, 'create', async (values) => {
        created = values;
        return values;
    });

    await runWithBranchContext(branchId, () => confirmBranchInvestmentCollection(
        { productionDate },
        adminId,
    ));

    assert.equal(created.netProfit, 600);
    assert.equal(created.collectedAmount, 600);
});

test('requires a closed production day before confirming recovery', async (t) => {
    transactionMock(t);
    t.mock.method(Branch, 'findByPk', async () => ({ id: branchId }));
    t.mock.method(ProductionDay, 'findOne', async () => ({ isClosed: false }));

    await assert.rejects(
        runWithBranchContext(branchId, () => confirmBranchInvestmentCollection(
            { productionDate },
            adminId,
        )),
        { code: 'PRODUCTION_DAY_NOT_CLOSED' },
    );
});

test('prevents confirming investment recovery twice for the same date', async (t) => {
    transactionMock(t);
    t.mock.method(Branch, 'findByPk', async () => ({ id: branchId }));
    t.mock.method(ProductionDay, 'findOne', async () => ({ isClosed: true }));
    t.mock.method(BranchInvestmentCollection, 'findOne', async () => ({ id: 'existing' }));

    await assert.rejects(
        runWithBranchContext(branchId, () => confirmBranchInvestmentCollection(
            { productionDate },
            adminId,
        )),
        { code: 'COLLECTION_ALREADY_CONFIRMED' },
    );
});

test('rejects recovery when the closed day has zero or negative net profit', async (t) => {
    transactionMock(t);
    t.mock.method(Branch, 'findByPk', async () => ({ id: branchId }));
    t.mock.method(ProductionDay, 'findOne', async () => ({ isClosed: true }));
    t.mock.method(BranchInvestmentCollection, 'findOne', async () => null);
    t.mock.method(BranchInvestmentCollection, 'findAll', async () => []);
    t.mock.method(BranchInvestmentSetting, 'findOne', async () => ({
        investmentAmount: '100.00',
        collectionPercentage: '20.00',
    }));
    t.mock.method(ProductionRecord, 'findAll', async () => [{ totalProductionCost: '200.00' }]);
    t.mock.method(ProductionSaleItem, 'findAll', async () => [{ totalPrice: '100.00' }]);
    t.mock.method(OperatingExpense, 'findAll', async () => [{ amount: '10.00' }]);
    t.mock.method(BranchDailyExpenseSetting, 'findOne', async () => null);

    await assert.rejects(
        runWithBranchContext(branchId, () => confirmBranchInvestmentCollection(
            { productionDate },
            adminId,
        )),
        { code: 'NO_COLLECTABLE_PROFIT' },
    );
});

test('prevents lowering the investment below already collected funds', async (t) => {
    transactionMock(t);
    const setting = {
        investmentAmount: '100.00',
        collectionPercentage: '20.00',
        update: async () => {
            throw new Error('Settings must not change below the collected total.');
        },
    };
    t.mock.method(Branch, 'findByPk', async () => ({ id: branchId }));
    t.mock.method(BranchInvestmentSetting, 'findOrCreate', async () => [setting]);
    t.mock.method(BranchInvestmentCollection, 'findAll', async () => [{ collectedAmount: '75.00' }]);

    await assert.rejects(
        runWithBranchContext(branchId, () => updateBranchInvestmentSettings({
            investmentAmount: 50,
            collectionPercentage: 20,
        }, adminId)),
        { code: 'INVESTMENT_BELOW_COLLECTED' },
    );
});
