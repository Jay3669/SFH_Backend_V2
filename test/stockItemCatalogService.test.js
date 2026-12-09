import test from 'node:test';
import assert from 'node:assert/strict';
import database from '../src/config/database.js';
import Branch from '../src/models/branch.model.js';
import { StockCategory, StockItem, StockItemCatalog } from '../src/models/stock.model.js';
import {
    createStockItem,
    initializeBranchStockItems,
    updateStockItem,
} from '../src/services/stockService.js';
import { getBranchId, runWithBranchContext } from '../src/utils/branchContext.js';

const categoryId = 'c0ffee00-0000-4000-8000-000000000001';

test('creating a stock item shares its catalog entry and initializes branch-local balances', async (t) => {
    const catalog = {
        id: 'catalog-1',
        itemCode: 'ITM-000001',
        name: 'Rice',
        sku: 'RICE-01',
        categoryId,
        category: 'Grains',
        unit: 'kg',
        imageUrl: null,
        displayOrder: 1,
    };
    const branchRows = [
        { id: 'branch-a' },
        { id: 'branch-b' },
    ];

    t.mock.method(database.sequelize, 'transaction', async (callback) => callback({}));
    t.mock.method(database.sequelize, 'query', async () => []);
    t.mock.method(StockCategory, 'findByPk', async () => ({ id: categoryId, name: 'Grains' }));
    t.mock.method(StockItemCatalog, 'create', async (values) => ({ ...catalog, ...values }));
    t.mock.method(Branch, 'findAll', async () => branchRows);
    t.mock.method(StockItem, 'bulkCreate', async (rows) => {
        assert.equal(getBranchId(), undefined);
        return rows.map((row) => ({ ...row }));
    });

    const result = await runWithBranchContext('branch-a', () => createStockItem({
        name: 'Rice',
        sku: 'RICE-01',
        categoryId,
        unit: 'kg',
        displayOrder: 1,
        reorderLevel: 5,
    }));

    assert.equal(result.branchId, 'branch-a');
    assert.equal(result.catalogId, 'catalog-1');
    assert.deepEqual(StockItem.bulkCreate.mock.calls[0].arguments[0].map((item) => ({
        branchId: item.branchId,
        itemCode: item.itemCode,
        quantity: item.quantity,
        reorderLevel: item.reorderLevel,
        unitCost: item.unitCost,
    })), [
        { branchId: 'branch-a', itemCode: 'ITM-000001', quantity: 0, reorderLevel: 5, unitCost: 0 },
        { branchId: 'branch-b', itemCode: 'ITM-000001', quantity: 0, reorderLevel: 0, unitCost: 0 },
    ]);
});

test('new branches receive shared catalog entries with empty local inventory', async (t) => {
    const catalogItems = [{
        id: 'catalog-1',
        itemCode: 'ITM-000001',
        name: 'Rice',
        sku: 'RICE-01',
        categoryId,
        category: 'Grains',
        unit: 'kg',
        imageUrl: null,
        displayOrder: 1,
    }];

    t.mock.method(StockItemCatalog, 'findAll', async () => catalogItems);
    t.mock.method(StockItem, 'bulkCreate', async (rows) => {
        assert.equal(getBranchId(), undefined);
        return rows;
    });

    const rows = await runWithBranchContext('branch-current', () => (
        initializeBranchStockItems('branch-new', {})
    ));

    assert.equal(rows.length, 1);
    assert.deepEqual({
        catalogId: rows[0].catalogId,
        branchId: rows[0].branchId,
        quantity: rows[0].quantity,
        reorderLevel: rows[0].reorderLevel,
        unitCost: rows[0].unitCost,
        expiryDate: rows[0].expiryDate,
    }, {
        catalogId: 'catalog-1',
        branchId: 'branch-new',
        quantity: 0,
        reorderLevel: 0,
        unitCost: 0,
        expiryDate: null,
    });
});

test('updating an item changes shared details globally and inventory settings locally', async (t) => {
    const item = {
        id: 'item-a',
        catalogId: 'catalog-1',
        update: async (values) => Object.assign(item, values),
        reload: async () => item,
    };
    const catalogItem = {
        id: 'catalog-1',
        update: async (values) => Object.assign(catalogItem, values),
    };

    t.mock.method(database.sequelize, 'transaction', async (callback) => callback({
        LOCK: { UPDATE: 'UPDATE' },
    }));
    t.mock.method(StockItem, 'findByPk', async () => item);
    t.mock.method(StockItem, 'update', async (values, options) => {
        assert.equal(getBranchId(), undefined);
        assert.deepEqual(options.where, { catalogId: 'catalog-1' });
        Object.assign(item, values);
        return [2];
    });
    t.mock.method(StockItemCatalog, 'findByPk', async () => catalogItem);

    await runWithBranchContext('branch-a', () => updateStockItem(
        'c0ffee00-0000-4000-8000-000000000002',
        { name: 'Brown rice', reorderLevel: 8 },
    ));

    assert.equal(catalogItem.name, 'Brown rice');
    assert.equal(item.name, 'Brown rice');
    assert.equal(item.reorderLevel, 8);
});
