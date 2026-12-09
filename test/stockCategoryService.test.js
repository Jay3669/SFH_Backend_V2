import test from 'node:test';
import assert from 'node:assert/strict';
import { listStockCategories } from '../src/services/stockCategoryService.js';
import { StockCategory, StockItemCatalog } from '../src/models/stock.model.js';
import { initializeAssociations } from '../src/models/index.js';
import { getBranchId, runWithBranchContext } from '../src/utils/branchContext.js';

initializeAssociations();

test('shared stock categories are not registered as branch-scoped models', () => {
    assert.equal(StockCategory.rawAttributes.branchId, undefined);
});

test('listing categories does not pass the array index as a transaction', async (t) => {
    const categories = [
        { id: 'category-1', toJSON: () => ({ id: 'category-1' }) },
        { id: 'category-2', toJSON: () => ({ id: 'category-2' }) },
    ];

    t.mock.method(StockCategory, 'findAll', async () => categories);
    t.mock.method(StockItemCatalog, 'count', async (options) => {
        assert.equal(options.transaction, undefined);
        assert.equal(getBranchId(), undefined);
        return 0;
    });

    const result = await runWithBranchContext('branch-a', () => listStockCategories());

    assert.deepEqual(result, [
        { id: 'category-1', itemCount: 0 },
        { id: 'category-2', itemCount: 0 },
    ]);
});
