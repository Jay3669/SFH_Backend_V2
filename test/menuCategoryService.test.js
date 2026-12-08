import test from 'node:test';
import assert from 'node:assert/strict';
import database from '../src/config/database.js';
import MenuCategory from '../src/models/menuCategory.model.js';
import MenuItem from '../src/models/menuItem.model.js';
import {
    createMenuCategory,
    deleteMenuCategory,
    updateMenuCategory,
} from '../src/services/menuCategoryService.js';
import { getBranchId, runWithBranchContext } from '../src/utils/branchContext.js';

test('menu category creation assigns the next display order when omitted', async (t) => {
    const transaction = {};
    let createdValues;
    t.mock.method(database.sequelize, 'transaction', async (callback) => callback(transaction));
    t.mock.method(database.sequelize, 'query', async (sql, options) => {
        assert.match(sql, /LOCK TABLE .*menu_categories/);
        assert.equal(options.transaction, transaction);
        return [];
    });
    t.mock.method(MenuCategory, 'max', async (field, options) => {
        assert.equal(field, 'displayOrder');
        assert.equal(options.transaction, transaction);
        return 4;
    });
    t.mock.method(MenuCategory, 'create', async (values, options) => {
        createdValues = values;
        assert.equal(options.transaction, transaction);
        return { toJSON: () => ({ id: 'category-id', ...values }) };
    });

    const result = await createMenuCategory({
        name: 'Breakfast & Tiffins',
        description: 'Start your morning right.',
        isActive: true,
    });

    assert.equal(createdValues.displayOrder, 5);
    assert.equal(result.displayOrder, 5);
    assert.equal(result.menuItemCount, 0);
});

test('renaming a shared category updates menu items across branches', async (t) => {
    const transaction = { LOCK: { UPDATE: 'UPDATE' } };
    const category = {
        id: 'a0000000-0000-4000-8000-000000000001',
        update: async (values) => Object.assign(category, values),
        toJSON: () => ({ id: category.id, name: category.name }),
    };
    t.mock.method(database.sequelize, 'transaction', async (callback) => callback(transaction));
    t.mock.method(MenuCategory, 'findByPk', async (id, options) => {
        assert.equal(id, category.id);
        assert.equal(options.transaction, transaction);
        return category;
    });
    t.mock.method(MenuItem, 'update', async (values, options) => {
        assert.equal(getBranchId(), undefined);
        assert.deepEqual(values, { category: 'Brunch' });
        assert.deepEqual(options.where, { categoryId: category.id });
        return [2];
    });
    t.mock.method(MenuItem, 'count', async (options) => {
        assert.equal(getBranchId(), undefined);
        assert.deepEqual(options.where, { categoryId: category.id });
        return 2;
    });

    const result = await runWithBranchContext('branch-a', () => updateMenuCategory(category.id, {
        name: 'Brunch',
    }));

    assert.equal(result.name, 'Brunch');
    assert.equal(result.menuItemCount, 2);
});

test('a shared category used by another branch is deactivated, not deleted', async (t) => {
    const transaction = { LOCK: { UPDATE: 'UPDATE' } };
    const category = {
        id: 'a0000000-0000-4000-8000-000000000002',
        isActive: true,
        update: async (values) => Object.assign(category, values),
        destroy: async () => assert.fail('A category referenced by another branch must not be deleted.'),
        toJSON: () => ({ id: category.id, isActive: category.isActive }),
    };
    t.mock.method(database.sequelize, 'transaction', async (callback) => callback(transaction));
    t.mock.method(MenuCategory, 'findByPk', async (id) => {
        assert.equal(id, category.id);
        return category;
    });
    t.mock.method(MenuItem, 'count', async (options) => {
        assert.equal(getBranchId(), undefined);
        assert.deepEqual(options.where, { categoryId: category.id });
        return 1;
    });

    const result = await runWithBranchContext('branch-a', () => deleteMenuCategory(category.id));

    assert.equal(result.deactivated, true);
    assert.equal(result.associatedMenuItemCount, 1);
    assert.equal(category.isActive, false);
});
