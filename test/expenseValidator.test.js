import test from 'node:test';
import assert from 'node:assert/strict';
import {
    validateBranchExpenseSettings,
    validateExpenseInput,
    validateExpensePaymentInput,
    validateExpenseReason,
} from '../src/validators/expenseValidator.js';

const branchId = '3b241101-e2bb-4255-8caf-4136c566a962';
const categoryId = '3b241101-e2bb-4255-8caf-4136c566a963';
const expense = {
    branchId,
    expenseDate: '2026-11-29',
    expenseTime: '10:30',
    categoryId,
    expenseName: 'Vegetable delivery',
    quantity: 2,
    unit: 'kg',
    unitPrice: 50,
    amount: 100,
    paymentMethod: 'cash',
    description: 'Tomatoes and onions',
};

test('expense validation accepts quantity pricing and rejects mismatched totals', () => {
    assert.equal(validateExpenseInput(expense).value.amount, 100);
    assert.match(validateExpenseInput({ ...expense, amount: 120 }).error, /quantity multiplied/);
    assert.match(validateExpenseInput({ ...expense, expenseDate: '2026-02-30' }).error, /YYYY-MM-DD/);
    assert.match(validateExpenseInput({ ...expense, paymentMethod: 'wallet' }).error, /paymentMethod/);
});

test('expense payments reject credit as a payment tender and require positive amounts', () => {
    assert.equal(validateExpensePaymentInput({
        amount: '10.00',
        paymentMethod: 'upi',
    }).value.amount, 10);
    assert.match(validateExpensePaymentInput({
        amount: 10,
        paymentMethod: 'credit',
    }).error, /paymentMethod/);
    assert.match(validateExpensePaymentInput({
        amount: 0,
        paymentMethod: 'cash',
    }).error, /amount/);
});

test('approval reasons and branch receipt limits are validated', () => {
    assert.match(validateExpenseReason({}).error, /reason/);
    assert.equal(validateExpenseReason({ reason: 'Wrong invoice' }).value, 'Wrong invoice');
    assert.deepEqual(validateBranchExpenseSettings({
        perExpenseLimit: '5000',
        dailyLimit: 10000,
        receiptRequiredAbove: null,
    }).value, {
        perExpenseLimit: 5000,
        dailyLimit: 10000,
        receiptRequiredAbove: null,
    });
    assert.match(validateBranchExpenseSettings({ dailyLimit: -1 }).error, /dailyLimit/);
});
