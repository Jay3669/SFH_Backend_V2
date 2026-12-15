import test from 'node:test';
import assert from 'node:assert/strict';
import {
    validateCancellationInput,
    validateMenuItemInput,
    validateOperatingExpenseInput,
    validateProductionDayInput,
    validateProductionInput,
    validateProductionSaleInput,
    validateRecipeVersionInput,
} from '../src/validators/productionValidator.js';
import { ProductionError, resolvePackingCharge } from '../src/services/productionService.js';

const uuid = '3b241101-e2bb-4255-8caf-4136c566a962';

test('menu item validation accepts and bounds a non-negative price', () => {
    const result = validateMenuItemInput({
        name: 'Masala Dosa',
        categoryId: uuid,
        price: 129.5,
        displayOrder: 3,
    });
    assert.deepEqual(result.value, {
        name: 'Masala Dosa',
        categoryId: uuid,
        price: 129.5,
        displayOrder: 3,
    });
    assert.equal(validateMenuItemInput({ name: 'Masala Dosa', categoryId: uuid }).value.price, undefined);
    for (const price of [-1, 1.234, Number.NaN, 10_000_000_000, '129.50']) {
        assert.match(validateMenuItemInput({ name: 'Masala Dosa', categoryId: uuid, price }).error, /price/);
    }
    for (const displayOrder of [-1, 1.5, 2_147_483_648]) {
        assert.match(
            validateMenuItemInput({ name: 'Masala Dosa', categoryId: uuid, displayOrder }).error,
            /displayOrder/,
        );
    }
});

test('menu item groups validate unique prepared and stock-backed variants', () => {
    const result = validateMenuItemInput({
        name: 'Idli',
        categoryId: uuid,
        variants: [
            { name: '3 pcs', price: 20, imageUrl: ' https://example.com/idli-3.jpg ' },
            { name: '4 pcs', price: 30 },
            { name: '6 pcs', price: 45, fulfillmentType: 'prepared' },
        ],
    });
    assert.deepEqual(result.value.variants, [
        {
            name: '3 pcs',
            price: 20,
            fulfillmentType: 'prepared',
            stockItemId: null,
            imageUrl: 'https://example.com/idli-3.jpg',
        },
        { name: '4 pcs', price: 30, fulfillmentType: 'prepared', stockItemId: null },
        { name: '6 pcs', price: 45, fulfillmentType: 'prepared', stockItemId: null },
    ]);
    assert.match(validateMenuItemInput({
        name: 'Idli',
        categoryId: uuid,
        variants: [
            { name: '3 pcs', price: 20 },
            { name: '3 PCS', price: 25 },
        ],
    }).error, /unique/);
    assert.match(validateMenuItemInput({
        name: 'Thums Up',
        categoryId: uuid,
        variants: [{ name: '250 ml', price: 35, fulfillmentType: 'stock' }],
    }).error, /stock item/);
    assert.deepEqual(validateMenuItemInput({
        variants: [{ name: '250 ml', price: 35, fulfillmentType: 'prepared' }],
    }, true).value.variants, [
        { name: '250 ml', price: 35, fulfillmentType: 'prepared', stockItemId: null },
    ]);
    assert.deepEqual(validateMenuItemInput({
        variantImageUrl: ' https://example.com/variant.jpg ',
    }, true).value, {
        variantImageUrl: 'https://example.com/variant.jpg',
    });
    assert.deepEqual(validateMenuItemInput({ variantImageUrl: null }, true).value, {
        variantImageUrl: null,
    });
    assert.match(validateMenuItemInput({
        name: 'Idli',
        categoryId: uuid,
        variants: [{ name: '3 pcs', price: 20, imageUrl: 'x'.repeat(2049) }],
    }).error, /imageUrl/);
    assert.match(validateMenuItemInput({
        variantImageUrl: 'x'.repeat(2049),
    }, true).error, /variantImageUrl/);
});

test('production validation rejects impossible dates and requires an idempotency key', () => {
    assert.match(
        validateProductionInput({
            recipeId: uuid,
            quantity: 1,
            productionDate: '2025-14-40',
        }, true).error,
        /YYYY-MM-DD/,
    );
    assert.match(
        validateProductionInput({ recipeId: uuid, quantity: 1 }, false).error,
        /idempotencyKey/,
    );
});

test('recipe validation rejects duplicate stock lines and unknown properties', () => {
    const body = {
        baseProductionQuantity: 1,
        baseProductionUnit: 'kg',
        expectedPlateCount: 4,
        wastagePercentage: 2,
        ingredients: [
            { stockItemId: uuid, quantity: 100, unit: 'g' },
            { stockItemId: uuid, quantity: 50, unit: 'g' },
        ],
    };
    assert.match(validateRecipeVersionInput(body).error, /once/);
    assert.match(
        validateRecipeVersionInput({ ...body, ingredients: [body.ingredients[0]], secret: true }).error,
        /Unsupported recipe field/,
    );
});

test('cancellation validation requires a reason and no longer accepts manual recovery quantities', () => {
    assert.match(validateCancellationInput({}).error, /reason/);
    assert.deepEqual(validateCancellationInput({
        reason: 'Batch stopped',
        notes: 'Return the whole batch to inventory.',
    }).value, {
        reason: 'Batch stopped',
        notes: 'Return the whole batch to inventory.',
    });
    assert.match(validateCancellationInput({
        reason: 'Batch stopped',
        recoveries: [{ productionIngredientId: uuid, quantityRecovered: 0.5 }],
    }).error, /Unsupported cancellation field/);
});

test('POS sale validation requires whole plate quantities and a supported payment method', () => {
    const body = {
        productionDate: '2026-11-20',
        idempotencyKey: 'checkout-key-1',
        paymentMethod: 'upi',
        discountAmount: 10,
        taxRate: 5,
        packingCharge: 2,
        items: [{ menuItemId: uuid, quantity: 2 }],
    };
    assert.deepEqual(validateProductionSaleInput(body).value, {
        ...body,
        orderType: 'takeaway',
        items: [{ menuItemId: uuid, quantity: 2 }],
    });
    assert.match(validateProductionSaleInput({
        ...body,
        items: [{ menuItemId: uuid, quantity: 1.5 }],
    }).error, /whole-number/);
    assert.equal(validateProductionSaleInput({ ...body, orderType: 'dine_in' }).value.orderType, 'dine_in');
    assert.equal(validateProductionSaleInput(body).value.orderType, 'takeaway');
    assert.match(validateProductionSaleInput({ ...body, orderType: 'delivery' }).error, /orderType/);
    assert.match(validateProductionSaleInput({ ...body, paymentMethod: 'wallet' }).error, /paymentMethod/);
    assert.match(validateProductionSaleInput({ ...body, paymentStatus: 'completed' }).error, /Unsupported sale field/);
});

test('POS split payments require two distinct positive tenders', () => {
    const body = {
        productionDate: '2026-11-20',
        idempotencyKey: 'checkout-split-1',
        paymentMethod: 'split',
        discountAmount: 0,
        items: [{ menuItemId: uuid, quantity: 1 }],
    };
    const split = validateProductionSaleInput({
        ...body,
        paymentBreakdown: { cash: 25, card: 75 },
    });

    test('packing charge resolution respects dine-in, fixed, and custom configurations', () => {
        assert.equal(resolvePackingCharge({
            orderType: 'dine_in',
            packingSettings: { enabled: true, mode: 'fixed', amount: 10 },
            requestedAmount: 0,
        }), 0);
        assert.equal(resolvePackingCharge({
            orderType: 'takeaway',
            packingSettings: { enabled: true, mode: 'fixed', amount: 10 },
        }), 10);
        assert.equal(resolvePackingCharge({
            orderType: 'takeaway',
            packingSettings: { enabled: true, mode: 'custom', amount: 0 },
            requestedAmount: 7.5,
        }), 7.5);
        assert.throws(() => resolvePackingCharge({
            orderType: 'takeaway',
            packingSettings: { enabled: true, mode: 'fixed', amount: 10 },
            requestedAmount: 7.5,
        }), /controlled by application settings/);
        assert.throws(() => resolvePackingCharge({
            orderType: 'dine_in',
            packingSettings: { enabled: true, mode: 'fixed', amount: 10 },
            requestedAmount: 10,
        }), /not applicable/);
        assert.throws(() => resolvePackingCharge({
            orderType: 'takeaway',
            packingSettings: { enabled: true, mode: 'custom', amount: 0 },
        }), (error) => error instanceof ProductionError && /custom packing charge/.test(error.message));
    });
    assert.deepEqual(split.value.paymentBreakdown, { cash: 25, card: 75 });
    assert.match(validateProductionSaleInput({
        ...body,
        paymentBreakdown: { cash: 100 },
    }).error, /exactly two distinct/);
    assert.match(validateProductionSaleInput({
        ...body,
        paymentBreakdown: { cash: 0, card: 100 },
    }).error, /paymentBreakdown.cash/);
    assert.match(validateProductionSaleInput({
        ...body,
        paymentBreakdown: { cash: 50, wallet: 50 },
    }).error, /exactly two distinct/);
});

test('daily closing and operating expenses validate dates and positive amounts', () => {
    assert.equal(validateProductionDayInput({ productionDate: '2026-02-30' }).error !== undefined, true);
    assert.equal(validateProductionDayInput({ productionDate: '2026-11-20' }).value.productionDate, '2026-11-20');
    assert.match(validateOperatingExpenseInput({
        expenseDate: '2026-11-20',
        category: 'Rent',
        description: 'November rent',
        amount: 0,
    }).error, /amount/);
});
