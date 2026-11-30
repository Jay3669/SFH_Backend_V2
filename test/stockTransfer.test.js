import test from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import database from '../src/config/database.js';
import Branch from '../src/models/branch.model.js';
import { StockItem, StockMovement } from '../src/models/stock.model.js';
import { runWithBranchContext, getBranchId } from '../src/utils/branchContext.js';
import { getStockSummary, transferStockItem } from '../src/services/stockService.js';

const sourceBranchId = 'a6aeb600-00c4-4f39-9b29-90e812c02885';
const destinationBranchId = 'b6aeb600-00c4-4f39-9b29-90e812c02885';
const sourceItemId = 'a6aeb600-00c4-4f39-9b29-90e812c02886';
const destinationItemId = 'b6aeb600-00c4-4f39-9b29-90e812c02886';
const actorUserId = 'a6aeb600-00c4-4f39-9b29-90e812c02887';

function setupTransferMocks(t, { sourceQuantity = '10.000', destinationUnit = 'kg' } = {}) {
    const sourceItem = {
        id: sourceItemId,
        isActive: true,
        quantity: sourceQuantity,
        unit: 'kg',
        unitCost: '6.00',
        update: async function update(values) {
            Object.assign(this, values);
        },
    };
    const destinationItem = {
        id: destinationItemId,
        isActive: true,
        quantity: '2.000',
        unit: destinationUnit,
        unitCost: '4.00',
        update: async function update(values) {
            Object.assign(this, values);
        },
    };
    const movements = [];

    t.mock.method(database.sequelize, 'transaction', async (callback) => callback({
        LOCK: { UPDATE: 'UPDATE' },
    }));
    t.mock.method(Branch, 'findByPk', async (id) => ({
        id,
        name: id === sourceBranchId ? 'Source Branch' : 'Destination Branch',
    }));
    t.mock.method(StockItem, 'findByPk', async (id) => {
        if (getBranchId() === sourceBranchId && id === sourceItemId) return sourceItem;
        if (getBranchId() === destinationBranchId && id === destinationItemId) return destinationItem;
        return null;
    });
    t.mock.method(StockMovement, 'create', async (values) => {
        const movement = { ...values, branchId: getBranchId() };
        movements.push(movement);
        return movement;
    });

    return { sourceItem, destinationItem, movements };
}

test('transfers stock between branches with linked movement records and weighted cost', async (t) => {
    const { sourceItem, destinationItem, movements } = setupTransferMocks(t);
    const result = await runWithBranchContext(sourceBranchId, () => transferStockItem({
        itemId: sourceItemId,
        body: {
            destinationBranchId,
            destinationStockItemId: destinationItemId,
            quantity: 3,
        },
        actorUserId,
    }));

    assert.equal(sourceItem.quantity, 7);
    assert.equal(destinationItem.quantity, 5);
    assert.equal(destinationItem.unitCost, 5.2);
    assert.equal(movements.length, 2);
    assert.equal(movements[0].branchId, sourceBranchId);
    assert.equal(movements[0].type, 'out');
    assert.equal(movements[1].branchId, destinationBranchId);
    assert.equal(movements[1].type, 'in');
    assert.equal(movements[0].referenceId, result.transferId);
    assert.equal(movements[1].referenceId, result.transferId);
    assert.equal(movements[0].referenceType, 'branch_transfer');
    assert.equal(movements[1].referenceType, 'branch_transfer');
});

test('rejects transfers that exceed source stock without changing either branch', async (t) => {
    const { sourceItem, destinationItem, movements } = setupTransferMocks(t, { sourceQuantity: '2.000' });
    await assert.rejects(
        runWithBranchContext(sourceBranchId, () => transferStockItem({
            itemId: sourceItemId,
            body: {
                destinationBranchId,
                destinationStockItemId: destinationItemId,
                quantity: 3,
            },
            actorUserId,
        })),
        { code: 'INSUFFICIENT_STOCK' },
    );

    assert.equal(sourceItem.quantity, '2.000');
    assert.equal(destinationItem.quantity, '2.000');
    assert.deepEqual(movements, []);
});

test('rejects transfers between stock items that use different units', async (t) => {
    const { sourceItem, destinationItem, movements } = setupTransferMocks(t, { destinationUnit: 'litre' });
    await assert.rejects(
        runWithBranchContext(sourceBranchId, () => transferStockItem({
            itemId: sourceItemId,
            body: {
                destinationBranchId,
                destinationStockItemId: destinationItemId,
                quantity: 1,
            },
            actorUserId,
        })),
        { code: 'UNIT_MISMATCH' },
    );

    assert.equal(sourceItem.quantity, '10.000');
    assert.equal(destinationItem.quantity, '2.000');
    assert.deepEqual(movements, []);
});

test('excludes branch transfers from daily stock usage', async (t) => {
    let issueQuery;
    t.mock.method(StockItem, 'findAll', async () => []);
    t.mock.method(StockMovement, 'findAll', async (options) => {
        if (options.where?.type === 'out') issueQuery = options;
        return [];
    });

    await getStockSummary();

    assert.deepEqual(issueQuery.where[Op.or], [
        { referenceType: null },
        { referenceType: { [Op.ne]: 'branch_transfer' } },
    ]);
});
