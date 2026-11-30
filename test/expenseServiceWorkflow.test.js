import test from 'node:test';
import assert from 'node:assert/strict';
import { sequelize } from '../src/config/db.js';
import {
    ExpenseApproval,
    ExpenseAttachment,
    ExpenseAuditLog,
    ExpensePayment,
    OperatingExpense,
} from '../src/models/index.js';
import { listExpensesController } from '../src/controllers/expenseController.js';
import {
    decideExpense,
    recordExpensePayment,
} from '../src/services/expenseService.js';

const branchId = 'a6aeb600-00c4-4f39-9b29-90e812c02885';
const expenseId = 'a6aeb600-00c4-4f39-9b29-90e812c02886';
const actorId = 'a6aeb600-00c4-4f39-9b29-90e812c02887';

function transactionMock(t) {
    t.mock.method(sequelize, 'transaction', async (callback) => callback({
        LOCK: { UPDATE: 'UPDATE' },
    }));
}

test('prevents a manager from approving their own expense before writing a decision', async (t) => {
    transactionMock(t);
    const updates = [];
    t.mock.method(OperatingExpense, 'findOne', async () => ({
        id: expenseId,
        branchId,
        createdBy: actorId,
        approvalStatus: 'pending_approval',
        update: async (values) => updates.push(values),
    }));
    t.mock.method(ExpenseApproval, 'create', async () => {
        throw new Error('Self-approval must not create approval history.');
    });

    await assert.rejects(
        decideExpense(expenseId, branchId, actorId, 'manager', 'approved', ''),
        { code: 'SELF_APPROVAL_FORBIDDEN' },
    );
    assert.deepEqual(updates, []);
});

test('rejects expense-list requests for a branch outside the user assignment', async () => {
    let statusCode;
    let responseBody;
    const response = {
        status(code) {
            statusCode = code;
            return this;
        },
        json(body) {
            responseBody = body;
            return this;
        },
    };

    await listExpensesController({
        user: { id: actorId, role: 'employee', branchId },
        query: { branchId: 'b6aeb600-00c4-4f39-9b29-90e812c02885' },
        get: () => undefined,
    }, response, (error) => { throw error; });

    assert.equal(statusCode, 403);
    assert.match(JSON.stringify(responseBody), /BRANCH_ACCESS_DENIED/);
});

test('records a partial payment and returns its outstanding balance', async (t) => {
    transactionMock(t);
    const updates = [];
    const expense = {
        id: expenseId,
        branchId,
        amount: '100.00',
        approvalStatus: 'approved',
        paymentStatus: 'unpaid',
        update: async function update(values) {
            updates.push(values);
            Object.assign(this, values);
        },
    };
    const payment = {
        id: 'a6aeb600-00c4-4f39-9b29-90e812c02888',
        expenseId,
        amount: '40.00',
        paymentMethod: 'cash',
        status: 'completed',
    };
    t.mock.method(OperatingExpense, 'findOne', async () => expense);
    t.mock.method(ExpensePayment, 'findOne', async () => null);
    t.mock.method(ExpensePayment, 'findAll', async (options) => (
        options.transaction ? [] : [payment]
    ));
    t.mock.method(ExpensePayment, 'create', async () => payment);
    t.mock.method(ExpenseAuditLog, 'create', async () => ({}));
    t.mock.method(ExpenseApproval, 'findAll', async () => []);
    t.mock.method(ExpenseAttachment, 'findAll', async () => []);
    t.mock.method(ExpenseAuditLog, 'findAll', async () => []);

    const result = await recordExpensePayment(
        expenseId,
        branchId,
        actorId,
        { amount: 40, paymentMethod: 'cash', paidAt: new Date('2026-11-29T10:00:00.000Z') },
        'a6aeb600-00c4-4f39-9b29-90e812c02889',
    );

    assert.equal(updates[0].paymentStatus, 'partially_paid');
    assert.equal(result.paymentStatus, 'partially_paid');
    assert.equal(result.paidAmount, 40);
    assert.equal(result.outstandingAmount, 60);
    assert.equal(result.recordedPaymentId, payment.id);
});
