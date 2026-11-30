import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Op } from 'sequelize';
import { sequelize } from '../config/db.js';
import {
    Branch,
    BranchExpenseSetting,
    ExpenseApproval,
    ExpenseAttachment,
    ExpenseAuditLog,
    ExpenseCategory,
    ExpensePayment,
    ExpenseVendor,
    OperatingExpense,
} from '../models/index.js';

const APPROVAL_STATUSES = new Set(['draft', 'pending_approval', 'approved', 'rejected', 'cancelled']);
const PAYMENT_STATUSES = new Set(['unpaid', 'partially_paid', 'paid', 'reversed']);
const PAYMENT_METHODS = new Set(['cash', 'upi', 'card', 'bank_transfer', 'credit']);
const APPROVED_REPORT_STATUSES = ['approved'];
const MAX_REPORT_ROWS = 10000;
const DEFAULT_CATEGORIES = [
    'Vegetables & Fruits',
    'Meat & Poultry',
    'Groceries',
    'Dairy Products',
    'Beverages',
    'Staff Expenses',
    'Electricity',
    'Water',
    'Gas & Fuel',
    'Rent',
    'Maintenance',
    'Cleaning',
    'Packaging',
    'Transportation',
    'Marketing',
    'Internet & Phone',
    'Equipment',
    'Miscellaneous',
];

export class ExpenseServiceError extends Error {
    constructor(statusCode, message, code = 'EXPENSE_REQUEST_ERROR') {
        super(message);
        this.name = 'ExpenseServiceError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

export async function ensureExpenseSeedData() {
    await ExpenseCategory.bulkCreate(DEFAULT_CATEGORIES.map((name, index) => ({
        id: `03400000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        name,
        isDefault: true,
        isActive: true,
    })), { ignoreDuplicates: true });
    const branches = await Branch.findAll({ attributes: ['id'] });
    for (const branch of branches) {
        await BranchExpenseSetting.findOrCreate({
            where: { branchId: branch.id },
            defaults: { branchId: branch.id },
        });
    }
    const legacyExpenses = await OperatingExpense.findAll({
        where: {
            [Op.or]: [{ expenseNumber: null }, { expenseName: null }],
        },
    });
    for (const expense of legacyExpenses) {
        let category = await ExpenseCategory.findOne({
            where: { name: { [Op.iLike]: expense.category }, branchId: null },
        });
        if (!category) {
            category = await ExpenseCategory.create({
                name: expense.category,
                branchId: null,
                isDefault: false,
                isActive: true,
            });
        }
        await expense.update({
            expenseNumber: expense.expenseNumber || `LEGACY-${expense.id.slice(0, 10).toUpperCase()}`,
            expenseName: expense.expenseName || expense.description.slice(0, 160),
            categoryId: expense.categoryId || category.id,
            paymentMethod: expense.paymentMethod || 'cash',
            approvalStatus: 'approved',
            paymentStatus: 'paid',
            submittedAt: expense.submittedAt || expense.createdAt,
            approvedBy: expense.approvedBy || expense.createdBy,
            approvedAt: expense.approvedAt || expense.createdAt,
            updatedBy: expense.updatedBy || expense.createdBy,
        });
        if (expense.branchId && !await ExpensePayment.count({ where: { expenseId: expense.id } })) {
            await ExpensePayment.create({
                id: randomUUID(),
                branchId: expense.branchId,
                expenseId: expense.id,
                amount: expense.amount,
                paymentMethod: 'cash',
                paidAt: new Date(`${expense.expenseDate}T12:00:00+05:30`),
                recordedBy: expense.createdBy,
                status: 'completed',
            });
        }
    }
}

const fail = (statusCode, message, code) => {
    throw new ExpenseServiceError(statusCode, message, code);
};
const cents = (value) => Math.round(Number(value || 0) * 100);
const fromCents = (value) => Number((value / 100).toFixed(2));
const plain = (value) => value?.get ? value.get({ plain: true }) : value;
const isDateOnly = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const expenseIncludes = [
    { model: ExpenseCategory, as: 'expenseCategory', attributes: ['id', 'name', 'isActive'], required: false },
    { model: ExpenseVendor, as: 'vendor', attributes: ['id', 'name', 'contact', 'isActive'], required: false },
    { model: Branch, as: 'branch', attributes: ['id', 'name', 'code'], required: false },
    { association: 'creator', attributes: ['id', 'firstName', 'lastName', 'role'], required: false },
    { association: 'approver', attributes: ['id', 'firstName', 'lastName', 'role'], required: false },
];

function branchWhere(branchId, where = {}) {
    return branchId ? { ...where, branchId } : where;
}

function assertExpenseDateRange(query) {
    const { from, to } = query;
    if (from && !isDateOnly(from)) fail(400, 'from must be a YYYY-MM-DD date.', 'VALIDATION_ERROR');
    if (to && !isDateOnly(to)) fail(400, 'to must be a YYYY-MM-DD date.', 'VALIDATION_ERROR');
    if (from && to && from > to) fail(400, 'from must not be after to.', 'VALIDATION_ERROR');
}

function buildExpenseWhere(query, branchId, { defaultApproved = false } = {}) {
    assertExpenseDateRange(query);
    const where = branchWhere(branchId);
    if (query.from || query.to) {
        where.expenseDate = {
            ...(query.from ? { [Op.gte]: query.from } : {}),
            ...(query.to ? { [Op.lte]: query.to } : {}),
        };
    }
    const approvalStatus = query.approvalStatus || query.status;
    if (approvalStatus && approvalStatus !== 'all') {
        if (!APPROVAL_STATUSES.has(approvalStatus)) fail(400, 'status is not a valid expense approval status.', 'VALIDATION_ERROR');
        where.approvalStatus = approvalStatus;
    } else if (defaultApproved) {
        where.approvalStatus = { [Op.in]: APPROVED_REPORT_STATUSES };
    }
    if (query.paymentStatus && query.paymentStatus !== 'all') {
        if (!PAYMENT_STATUSES.has(query.paymentStatus)) fail(400, 'paymentStatus is not valid.', 'VALIDATION_ERROR');
        where.paymentStatus = query.paymentStatus;
    }
    if (query.paymentMethod && query.paymentMethod !== 'all') {
        if (!PAYMENT_METHODS.has(query.paymentMethod)) fail(400, 'paymentMethod is not valid.', 'VALIDATION_ERROR');
        where.paymentMethod = query.paymentMethod;
    }
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.vendorId) where.vendorId = query.vendorId;
    if (query.employeeId) where.createdBy = query.employeeId;
    if (query.search) {
        if (typeof query.search !== 'string' || query.search.length > 100) {
            fail(400, 'search must be 100 characters or fewer.', 'VALIDATION_ERROR');
        }
        const search = `%${query.search.trim()}%`;
        where[Op.or] = [
            { expenseNumber: { [Op.iLike]: search } },
            { expenseName: { [Op.iLike]: search } },
            { category: { [Op.iLike]: search } },
            { description: { [Op.iLike]: search } },
            { paidTo: { [Op.iLike]: search } },
            { invoiceNumber: { [Op.iLike]: search } },
        ];
    }
    return where;
}

function pageOptions(query) {
    const page = Math.max(1, Number.parseInt(query.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit || '25', 10) || 25));
    const sortFields = new Set(['expenseDate', 'createdAt', 'amount', 'expenseNumber', 'approvalStatus']);
    const sort = sortFields.has(query.sort) ? query.sort : 'expenseDate';
    const direction = String(query.order || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    return { page, limit, offset: (page - 1) * limit, order: [[sort, direction], ['createdAt', 'DESC']] };
}

function paymentAmountsByExpense(expenseIds, transaction) {
    if (!expenseIds.length) return Promise.resolve(new Map());
    return ExpensePayment.findAll({
        where: { expenseId: { [Op.in]: expenseIds }, status: 'completed' },
        attributes: ['expenseId', 'amount'],
        transaction,
    }).then((payments) => {
        const totals = new Map();
        for (const payment of payments) {
            totals.set(payment.expenseId, (totals.get(payment.expenseId) || 0) + cents(payment.amount));
        }
        return totals;
    });
}

function addPaidAmounts(rows, paymentTotals) {
    return rows.map((row) => {
        const expense = plain(row);
        const paid = paymentTotals.get(expense.id) || 0;
        const amount = cents(expense.amount);
        return {
            ...expense,
            paidAmount: fromCents(paid),
            outstandingAmount: fromCents(Math.max(0, amount - paid)),
        };
    });
}

async function findExpense(expenseId, branchId, transaction, lock = false) {
    if (!expenseId) fail(400, 'A valid expense identifier is required.', 'VALIDATION_ERROR');
    const expense = await OperatingExpense.findOne({
        where: branchWhere(branchId, { id: expenseId }),
        transaction,
        ...(lock && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
    });
    if (!expense) fail(404, 'Expense not found.', 'EXPENSE_NOT_FOUND');
    return expense;
}

async function getDetails(expenseId, branchId) {
    const expense = await OperatingExpense.findOne({
        where: branchWhere(branchId, { id: expenseId }),
        include: expenseIncludes,
    });
    if (!expense) return null;
    const [payments, approvalHistory, attachments, auditLogs, paidTotals] = await Promise.all([
        ExpensePayment.findAll({
            where: { expenseId },
            include: [{ association: 'recorder', attributes: ['id', 'firstName', 'lastName', 'role'], required: false }],
            order: [['paidAt', 'DESC']],
        }),
        ExpenseApproval.findAll({
            where: { expenseId },
            include: [{ association: 'actor', attributes: ['id', 'firstName', 'lastName', 'role'], required: false }],
            order: [['createdAt', 'DESC']],
        }),
        ExpenseAttachment.findAll({
            where: { expenseId },
            attributes: ['id', 'fileName', 'mimeType', 'fileSize', 'uploadedBy', 'createdAt'],
            order: [['createdAt', 'DESC']],
        }),
        ExpenseAuditLog.findAll({
            where: { expenseId },
            order: [['createdAt', 'DESC']],
        }),
        paymentAmountsByExpense([expenseId]),
    ]);
    return {
        ...plain(expense),
        payments: payments.map(plain),
        approvalHistory: approvalHistory.map(plain),
        attachments: attachments.map((attachment) => ({
            ...plain(attachment),
            downloadUrl: `/admin/expenses/${expenseId}/attachments/${attachment.id}`,
        })),
        auditLogs: auditLogs.map(plain),
        paidAmount: fromCents(paidTotals.get(expenseId) || 0),
        outstandingAmount: fromCents(Math.max(0, cents(expense.amount) - (paidTotals.get(expenseId) || 0))),
    };
}

async function writeAudit(expense, actorId, action, changes = {}, transaction) {
    await ExpenseAuditLog.create({
        branchId: expense.branchId,
        expenseId: expense.id,
        actorId,
        action,
        changes,
    }, { transaction });
}

async function writeApproval(expense, actorId, action, reason, transaction) {
    await ExpenseApproval.create({
        branchId: expense.branchId,
        expenseId: expense.id,
        actorId,
        action,
        reason: reason || null,
    }, { transaction });
}

async function getUsableCategory(categoryId, branchId, transaction) {
    const category = await ExpenseCategory.findOne({
        where: {
            id: categoryId,
            isActive: true,
            [Op.or]: [{ branchId: null }, { branchId }],
        },
        transaction,
    });
    if (!category) fail(400, 'Select an active expense category available to this branch.', 'CATEGORY_NOT_AVAILABLE');
    return category;
}

async function resolveExpenseValues(input, branchId, actorId, transaction) {
    const category = input.categoryId
        ? await getUsableCategory(input.categoryId, branchId, transaction)
        : null;
    let vendorId = input.vendorId || null;
    let paidTo = input.paidTo || null;
    if (vendorId) {
        const vendor = await ExpenseVendor.findOne({
            where: { id: vendorId, branchId, isActive: true },
            transaction,
        });
        if (!vendor) fail(400, 'Select an active vendor for this branch.', 'VENDOR_NOT_AVAILABLE');
        if (!paidTo) paidTo = vendor.name;
    }
    if (!category) fail(400, 'Select an active expense category.', 'CATEGORY_NOT_AVAILABLE');
    return {
        expenseDate: input.expenseDate,
        expenseTime: input.expenseTime || null,
        category: category.name.slice(0, 60),
        categoryId: category.id,
        expenseName: input.expenseName,
        quantity: input.quantity ?? null,
        unit: input.unit || null,
        unitPrice: input.unitPrice ?? null,
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        paidTo,
        vendorId,
        invoiceNumber: input.invoiceNumber || null,
        description: input.description || input.expenseName,
        updatedBy: actorId,
    };
}

async function verifyExpenseLimits(branchId, expenseDate, amount, filePresent, transaction, excludeExpenseId = null) {
    const settings = await BranchExpenseSetting.findOne({
        where: { branchId },
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (!settings) return;
    const perExpenseLimit = cents(settings.perExpenseLimit);
    if (perExpenseLimit > 0 && cents(amount) > perExpenseLimit) {
        fail(409, 'This expense exceeds the branch per-expense limit.', 'EXPENSE_LIMIT_EXCEEDED');
    }
    const receiptThreshold = settings.receiptRequiredAbove;
    if (receiptThreshold !== null && cents(amount) >= cents(receiptThreshold) && !filePresent) {
        fail(400, 'A receipt is required for expenses at or above the branch threshold.', 'RECEIPT_REQUIRED');
    }
    const dailyLimit = cents(settings.dailyLimit);
    if (dailyLimit > 0) {
        const where = {
            branchId,
            expenseDate,
            approvalStatus: { [Op.in]: ['pending_approval', 'approved'] },
            ...(excludeExpenseId ? { id: { [Op.ne]: excludeExpenseId } } : {}),
        };
        const dailyTotal = await OperatingExpense.sum('amount', { where, transaction });
        if ((cents(dailyTotal) || 0) + cents(amount) > dailyLimit) {
            fail(409, 'This expense would exceed the branch daily expense limit.', 'DAILY_EXPENSE_LIMIT_EXCEEDED');
        }
    }
}

function checkedAttachment(file) {
    if (!file) return null;
    const allowed = new Map([
        ['image/jpeg', new Set(['.jpg', '.jpeg'])],
        ['image/png', new Set(['.png'])],
        ['image/webp', new Set(['.webp'])],
        ['application/pdf', new Set(['.pdf'])],
    ]);
    const extension = path.extname(file.originalname || '').toLowerCase();
    if (!allowed.has(file.mimetype) || !allowed.get(file.mimetype).has(extension)) {
        fail(400, 'Receipt must be a JPEG, PNG, WebP image, or PDF with a matching file extension.', 'INVALID_ATTACHMENT');
    }
    const bytes = file.buffer;
    const validSignature = file.mimetype === 'application/pdf'
        ? bytes.subarray(0, 5).toString('ascii') === '%PDF-'
        : file.mimetype === 'image/png'
            ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : file.mimetype === 'image/jpeg'
                ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
                : bytes.subarray(0, 4).toString('ascii') === 'RIFF'
                    && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!validSignature) fail(400, 'The uploaded file does not match its declared type.', 'INVALID_ATTACHMENT');
    return file;
}

async function saveAttachment(expense, file, actorId, transaction) {
    if (!file) return null;
    const count = await ExpenseAttachment.count({ where: { expenseId: expense.id }, transaction });
    if (count >= 5) fail(409, 'An expense can have at most five receipt attachments.', 'ATTACHMENT_LIMIT_REACHED');
    const safeName = path.basename(String(file.originalname).replace(/\\/g, '/')).replace(/[\u0000-\u001f]/g, '').slice(0, 255);
    return ExpenseAttachment.create({
        branchId: expense.branchId,
        expenseId: expense.id,
        fileName: safeName,
        mimeType: file.mimetype,
        fileSize: file.size,
        fileData: file.buffer,
        uploadedBy: actorId,
    }, { transaction });
}

function attachmentRequired(settings, amount) {
    return settings?.receiptRequiredAbove !== null && settings?.receiptRequiredAbove !== undefined
        && cents(amount) >= cents(settings.receiptRequiredAbove);
}

export async function listExpenseCategories(branchId, includeInactive = false) {
    const where = includeInactive ? {} : { isActive: true };
    if (branchId) where[Op.or] = [{ branchId: null }, { branchId }];
    return ExpenseCategory.findAll({ where, order: [['name', 'ASC']] });
}

export async function createExpenseCategory(input, actorId, defaultBranchId = null) {
    const branchId = input.branchId === undefined ? defaultBranchId : input.branchId;
    return ExpenseCategory.create({
        name: input.name,
        branchId: branchId || null,
        isDefault: false,
        isActive: true,
        createdBy: actorId,
    });
}

export async function updateExpenseCategory(categoryId, input) {
    const category = await ExpenseCategory.findByPk(categoryId);
    if (!category) fail(404, 'Expense category not found.', 'CATEGORY_NOT_FOUND');
    if (category.isDefault) fail(409, 'Default expense categories cannot be edited or deleted.', 'DEFAULT_CATEGORY');
    await category.update(input);
    return category;
}

export async function deleteExpenseCategory(categoryId) {
    const category = await ExpenseCategory.findByPk(categoryId);
    if (!category) fail(404, 'Expense category not found.', 'CATEGORY_NOT_FOUND');
    if (category.isDefault) fail(409, 'Default expense categories cannot be deleted.', 'DEFAULT_CATEGORY');
    const usageCount = await OperatingExpense.count({ where: { categoryId } });
    if (usageCount > 0) fail(409, 'This category is used by expense records; deactivate it instead.', 'CATEGORY_IN_USE');
    await category.destroy();
    return { id: categoryId, deleted: true };
}

export async function listExpenseVendors(branchId, includeInactive = false) {
    const where = branchWhere(branchId, includeInactive ? {} : { isActive: true });
    return ExpenseVendor.findAll({ where, order: [['name', 'ASC']] });
}

export async function createExpenseVendor(input, branchId, actorId) {
    if (!branchId) fail(400, 'Select a branch before creating a vendor.', 'BRANCH_REQUIRED');
    const existing = await ExpenseVendor.findOne({
        where: { branchId, name: { [Op.iLike]: input.name } },
    });
    if (existing) fail(409, 'A vendor with this name already exists in the branch.', 'VENDOR_EXISTS');
    return ExpenseVendor.create({ ...input, branchId, createdBy: actorId, isActive: true });
}

export async function updateExpenseVendor(vendorId, branchId, input) {
    const vendor = await ExpenseVendor.findOne({ where: branchWhere(branchId, { id: vendorId }) });
    if (!vendor) fail(404, 'Expense vendor not found.', 'VENDOR_NOT_FOUND');
    if (input.name) {
        const duplicate = await ExpenseVendor.findOne({
            where: {
                branchId: vendor.branchId,
                name: { [Op.iLike]: input.name },
                id: { [Op.ne]: vendor.id },
            },
        });
        if (duplicate) fail(409, 'A vendor with this name already exists in the branch.', 'VENDOR_EXISTS');
    }
    await vendor.update({ ...input, branchId: vendor.branchId });
    return vendor;
}

export async function listExpenses(query, branchId) {
    const { page, limit, offset, order } = pageOptions(query);
    const where = buildExpenseWhere(query, branchId);
    const { rows, count } = await OperatingExpense.findAndCountAll({
        where,
        include: expenseIncludes,
        limit,
        offset,
        order,
        distinct: true,
    });
    const paymentTotals = await paymentAmountsByExpense(rows.map((row) => row.id));
    return {
        rows: addPaidAmounts(rows, paymentTotals),
        pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) },
    };
}

export async function getExpense(expenseId, branchId) {
    const result = await getDetails(expenseId, branchId);
    if (!result) fail(404, 'Expense not found.', 'EXPENSE_NOT_FOUND');
    return result;
}

export async function createExpense(input, branchId, actorId, actorRole, file) {
    checkedAttachment(file);
    const requestKey = input.requestKey || randomUUID();
    let expenseId;
    await sequelize.transaction(async (transaction) => {
        const existing = await OperatingExpense.findOne({
            where: { branchId, createdBy: actorId, requestKey },
            transaction,
        });
        if (existing) {
            expenseId = existing.id;
            return;
        }
        const values = await resolveExpenseValues(input, branchId, actorId, transaction);
        if (input.intent !== 'draft') {
            await verifyExpenseLimits(branchId, input.expenseDate, input.amount, Boolean(file), transaction);
        }
        const expenseIdValue = randomUUID();
        const dateCode = input.expenseDate.replace(/-/g, '');
        const approvalStatus = input.intent === 'draft' ? 'draft' : 'pending_approval';
        const expense = await OperatingExpense.create({
            id: expenseIdValue,
            ...values,
            branchId,
            expenseNumber: `EXP-${dateCode}-${expenseIdValue.slice(0, 8).toUpperCase()}`,
            createdBy: actorId,
            updatedBy: actorId,
            approvalStatus,
            paymentStatus: 'unpaid',
            submittedAt: approvalStatus === 'pending_approval' ? new Date() : null,
            requestKey,
        }, { transaction });
        expenseId = expense.id;
        await saveAttachment(expense, file, actorId, transaction);
        if (approvalStatus === 'pending_approval') {
            await writeApproval(expense, actorId, 'submitted', null, transaction);
        }
        await writeAudit(expense, actorId, 'created', {
            approvalStatus,
            amount: values.amount,
            categoryId: values.categoryId,
            sourceRole: actorRole,
        }, transaction);
    });
    return getExpense(expenseId, branchId);
}

export async function updateExpense(expenseId, input, branchId, actorId, actorRole, file) {
    checkedAttachment(file);
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, branchId, transaction, true);
        if (expense.approvalStatus !== 'draft') {
            fail(409, 'Only draft expenses can be edited. Cancel and re-enter approved records for corrections.', 'EXPENSE_IMMUTABLE');
        }
        if (actorRole === 'employee' && expense.createdBy !== actorId) {
            fail(403, 'Employees can edit only their own draft expenses.', 'EXPENSE_ACCESS_DENIED');
        }
        if (input.branchId && input.branchId !== expense.branchId) {
            fail(400, 'An expense cannot be moved to another branch.', 'BRANCH_MISMATCH');
        }
        const values = await resolveExpenseValues(input, expense.branchId, actorId, transaction);
        const previous = {
            expenseDate: expense.expenseDate,
            categoryId: expense.categoryId,
            expenseName: expense.expenseName,
            amount: expense.amount,
            paymentMethod: expense.paymentMethod,
        };
        await expense.update(values, { transaction });
        await saveAttachment(expense, file, actorId, transaction);
        await writeAudit(expense, actorId, 'draft_updated', {
            before: previous,
            after: {
                expenseDate: values.expenseDate,
                categoryId: values.categoryId,
                expenseName: values.expenseName,
                amount: values.amount,
                paymentMethod: values.paymentMethod,
            },
        }, transaction);
    });
    return getExpense(expenseId, branchId);
}

export async function submitExpense(expenseId, branchId, actorId, actorRole) {
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, branchId, transaction, true);
        if (expense.approvalStatus !== 'draft') fail(409, 'Only draft expenses can be submitted.', 'INVALID_EXPENSE_STATUS');
        if (actorRole === 'employee' && expense.createdBy !== actorId) {
            fail(403, 'Employees can submit only their own draft expenses.', 'EXPENSE_ACCESS_DENIED');
        }
        const [settings, attachmentCount] = await Promise.all([
            BranchExpenseSetting.findOne({ where: { branchId: expense.branchId }, transaction }),
            ExpenseAttachment.count({ where: { expenseId }, transaction }),
        ]);
        if (attachmentRequired(settings, expense.amount) && attachmentCount === 0) {
            fail(400, 'A receipt is required before this expense can be submitted.', 'RECEIPT_REQUIRED');
        }
        await verifyExpenseLimits(expense.branchId, expense.expenseDate, expense.amount, attachmentCount > 0, transaction, expense.id);
        await expense.update({
            approvalStatus: 'pending_approval',
            submittedAt: new Date(),
            updatedBy: actorId,
        }, { transaction });
        await writeApproval(expense, actorId, 'submitted', null, transaction);
        await writeAudit(expense, actorId, 'submitted', {}, transaction);
    });
    return getExpense(expenseId, branchId);
}

async function setApprovalDecision(expense, decision, actorId, reason, transaction, action) {
    const approved = decision === 'approved';
    await expense.update({
        approvalStatus: decision,
        approvedBy: approved ? actorId : null,
        approvedAt: approved ? new Date() : null,
        rejectionReason: approved ? null : reason,
        paymentStatus: approved && expense.approvalStatus !== 'approved'
            ? 'unpaid'
            : expense.paymentStatus,
        updatedBy: actorId,
    }, { transaction });
    await writeApproval(expense, actorId, action, approved ? reason : reason, transaction);
    await writeAudit(expense, actorId, action, {
        approvalStatus: decision,
        reason,
    }, transaction);
}

export async function decideExpense(expenseId, branchId, actorId, actorRole, decision, reason) {
    if (actorRole !== 'manager') fail(403, 'Only an authorized Manager can approve or reject expenses.', 'MANAGER_APPROVAL_REQUIRED');
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, branchId, transaction, true);
        if (expense.createdBy === actorId) fail(403, 'Managers cannot approve or reject their own expenses.', 'SELF_APPROVAL_FORBIDDEN');
        if (expense.approvalStatus !== 'pending_approval') {
            fail(409, 'Only pending expenses can be approved or rejected.', 'INVALID_EXPENSE_STATUS');
        }
        if (!['approved', 'rejected'].includes(decision)) fail(400, 'decision must be approved or rejected.', 'VALIDATION_ERROR');
        if (decision === 'rejected' && !reason) fail(400, 'A rejection reason is required.', 'REASON_REQUIRED');
        await setApprovalDecision(expense, decision, actorId, reason, transaction, decision);
    });
    return getExpense(expenseId, branchId);
}

export async function adminOverrideExpense(expenseId, actorId, decision, reason) {
    if (!['approved', 'rejected'].includes(decision)) fail(400, 'decision must be approved or rejected.', 'VALIDATION_ERROR');
    if (!reason) fail(400, 'An override reason is required.', 'REASON_REQUIRED');
    let branchId;
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, null, transaction, true);
        branchId = expense.branchId;
        if (['draft', 'cancelled'].includes(expense.approvalStatus)) {
            fail(409, 'Draft or cancelled expenses cannot be overridden.', 'INVALID_EXPENSE_STATUS');
        }
        const payments = await ExpensePayment.count({
            where: { expenseId, status: 'completed' },
            transaction,
        });
        if (expense.approvalStatus === 'approved' && decision === 'rejected' && payments > 0) {
            fail(409, 'Reverse recorded payments before overriding an approved expense as rejected.', 'PAYMENTS_MUST_BE_REVERSED');
        }
        await setApprovalDecision(
            expense,
            decision,
            actorId,
            reason,
            transaction,
            `admin_override_${decision}`,
        );
    });
    return getExpense(expenseId, branchId);
}

export async function recordExpensePayment(expenseId, branchId, actorId, input, requestKey) {
    let paymentId;
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, branchId, transaction, true);
        if (requestKey) {
            const existing = await ExpensePayment.findOne({
                where: { expenseId, branchId: expense.branchId, requestKey },
                transaction,
            });
            if (existing) {
                paymentId = existing.id;
                return;
            }
        }
        if (expense.approvalStatus !== 'approved') fail(409, 'Payments can be recorded only for approved expenses.', 'INVALID_EXPENSE_STATUS');
        const paymentRows = await ExpensePayment.findAll({
            where: { expenseId, status: 'completed' },
            attributes: ['amount'],
            transaction,
        });
        const paid = paymentRows.reduce((total, payment) => total + cents(payment.amount), 0);
        const due = cents(expense.amount) - paid;
        if (cents(input.amount) > due) fail(409, 'The payment exceeds the outstanding expense balance.', 'PAYMENT_EXCEEDS_BALANCE');
        const payment = await ExpensePayment.create({
            branchId: expense.branchId,
            expenseId,
            amount: input.amount,
            paymentMethod: input.paymentMethod,
            referenceNumber: input.referenceNumber,
            paidAt: input.paidAt,
            recordedBy: actorId,
            status: 'completed',
            requestKey: requestKey || null,
        }, { transaction });
        paymentId = payment.id;
        const totalPaid = paid + cents(input.amount);
        const paymentStatus = totalPaid === cents(expense.amount) ? 'paid' : 'partially_paid';
        await expense.update({ paymentStatus, updatedBy: actorId }, { transaction });
        await writeAudit(expense, actorId, 'payment_recorded', {
            paymentId: payment.id,
            amount: input.amount,
            paymentMethod: input.paymentMethod,
            paymentStatus,
        }, transaction);
    });
    return getDetails(expenseId, branchId).then((expense) => ({
        ...expense,
        recordedPaymentId: paymentId,
    }));
}

export async function reverseExpensePayment(expenseId, paymentId, branchId, actorId, reason) {
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, branchId, transaction, true);
        const payment = await ExpensePayment.findOne({
            where: { id: paymentId, expenseId, branchId: expense.branchId },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!payment) fail(404, 'Payment record not found.', 'PAYMENT_NOT_FOUND');
        if (payment.status !== 'completed') fail(409, 'This payment is already reversed.', 'PAYMENT_ALREADY_REVERSED');
        if (!reason) fail(400, 'A payment reversal reason is required.', 'REASON_REQUIRED');
        await payment.update({
            status: 'reversed',
            reversedAt: new Date(),
            reversedBy: actorId,
            reversalReason: reason,
        }, { transaction });
        const remaining = await ExpensePayment.findAll({
            where: { expenseId, status: 'completed' },
            attributes: ['amount'],
            transaction,
        });
        const totalPaid = remaining.reduce((total, row) => total + cents(row.amount), 0);
        const paymentStatus = totalPaid === 0
            ? 'unpaid'
            : totalPaid >= cents(expense.amount) ? 'paid' : 'partially_paid';
        await expense.update({ paymentStatus, updatedBy: actorId }, { transaction });
        await writeAudit(expense, actorId, 'payment_reversed', {
            paymentId,
            amount: payment.amount,
            reason,
            paymentStatus,
        }, transaction);
    });
    return getExpense(expenseId, branchId);
}

export async function cancelExpense(expenseId, branchId, actorId, reason) {
    if (!reason) fail(400, 'A cancellation reason is required.', 'REASON_REQUIRED');
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, branchId, transaction, true);
        if (expense.approvalStatus === 'cancelled') fail(409, 'This expense is already cancelled.', 'INVALID_EXPENSE_STATUS');
        const payments = await ExpensePayment.findAll({
            where: { expenseId, status: 'completed' },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (payments.length) {
            await ExpensePayment.update({
                status: 'reversed',
                reversedAt: new Date(),
                reversedBy: actorId,
                reversalReason: reason,
            }, {
                where: { expenseId, branchId: expense.branchId, status: 'completed' },
                transaction,
            });
        }
        await expense.update({
            approvalStatus: 'cancelled',
            paymentStatus: payments.length ? 'reversed' : expense.paymentStatus,
            rejectionReason: null,
            updatedBy: actorId,
        }, { transaction });
        await writeApproval(expense, actorId, 'cancelled', reason, transaction);
        await writeAudit(expense, actorId, 'cancelled', {
            reason,
            reversedPaymentCount: payments.length,
        }, transaction);
    });
    return getExpense(expenseId, branchId);
}

export async function addExpenseAttachment(expenseId, branchId, actorId, actorRole, file) {
    checkedAttachment(file);
    if (!file) fail(400, 'Choose a receipt file to upload.', 'ATTACHMENT_REQUIRED');
    await sequelize.transaction(async (transaction) => {
        const expense = await findExpense(expenseId, branchId, transaction, true);
        if (expense.approvalStatus !== 'draft') fail(409, 'Receipts can only be added to draft expenses.', 'EXPENSE_IMMUTABLE');
        if (actorRole === 'employee' && expense.createdBy !== actorId) {
            fail(403, 'Employees can attach receipts only to their own drafts.', 'EXPENSE_ACCESS_DENIED');
        }
        await saveAttachment(expense, file, actorId, transaction);
        await writeAudit(expense, actorId, 'receipt_uploaded', {
            fileName: file.originalname,
            fileSize: file.size,
        }, transaction);
    });
    return getExpense(expenseId, branchId);
}

export async function getExpenseAttachment(expenseId, attachmentId, branchId) {
    const attachment = await ExpenseAttachment.findOne({
        where: branchWhere(branchId, { id: attachmentId, expenseId }),
        attributes: ['id', 'branchId', 'expenseId', 'fileName', 'mimeType', 'fileSize', 'fileData'],
    });
    if (!attachment) fail(404, 'Receipt attachment not found.', 'ATTACHMENT_NOT_FOUND');
    return attachment;
}

export async function getExpenseAuditHistory(expenseId, branchId) {
    await findExpense(expenseId, branchId);
    return ExpenseAuditLog.findAll({
        where: { expenseId },
        include: [{ association: 'actor', attributes: ['id', 'firstName', 'lastName', 'role'], required: false }],
        order: [['createdAt', 'DESC']],
    });
}

async function getPaymentTotalsForRows(rows) {
    const ids = rows.map((row) => row.id);
    return paymentAmountsByExpense(ids);
}

export async function getExpenseDashboard(query, branchId) {
    const where = buildExpenseWhere(query, branchId);
    const expenses = await OperatingExpense.findAll({
        where,
        include: expenseIncludes,
        limit: MAX_REPORT_ROWS,
        order: [['expenseDate', 'ASC']],
    });
    const rows = expenses.map(plain);
    const paymentTotals = await getPaymentTotalsForRows(expenses);
    const approved = rows.filter((expense) => expense.approvalStatus === 'approved');
    const pending = rows.filter((expense) => expense.approvalStatus === 'pending_approval');
    const approvedTotal = approved.reduce((sum, expense) => sum + cents(expense.amount), 0);
    const paidTotal = approved.reduce((sum, expense) => sum + (paymentTotals.get(expense.id) || 0), 0);
    const pendingTotal = pending.reduce((sum, expense) => sum + cents(expense.amount), 0);
    const categories = new Map();
    const days = new Map();
    const branches = new Map();
    for (const expense of approved) {
        const amount = cents(expense.amount);
        const categoryName = expense.expenseCategory?.name || expense.category || 'Uncategorized';
        categories.set(categoryName, (categories.get(categoryName) || 0) + amount);
        days.set(expense.expenseDate, (days.get(expense.expenseDate) || 0) + amount);
        const branchName = expense.branch?.name || expense.branchId;
        branches.set(branchName, (branches.get(branchName) || 0) + amount);
    }
    const paymentRows = await ExpensePayment.findAll({
        where: {
            status: 'completed',
            ...(branchId ? { branchId } : {}),
            ...(query.from || query.to ? {
                paidAt: {
                    ...(query.from ? { [Op.gte]: new Date(`${query.from}T00:00:00.000Z`) } : {}),
                    ...(query.to ? { [Op.lte]: new Date(`${query.to}T23:59:59.999Z`) } : {}),
                },
            } : {}),
        },
        attributes: ['paymentMethod', 'amount'],
    });
    const methodTotals = new Map();
    for (const payment of paymentRows) {
        methodTotals.set(payment.paymentMethod, (methodTotals.get(payment.paymentMethod) || 0) + cents(payment.amount));
    }
    return {
        summary: {
            totalApprovedExpenses: fromCents(approvedTotal),
            paidAmount: fromCents(paidTotal),
            unpaidAmount: fromCents(Math.max(0, approvedTotal - paidTotal)),
            pendingApprovalAmount: fromCents(pendingTotal),
            expenseEntries: rows.length,
            pendingApprovalEntries: pending.length,
        },
        categoryBreakdown: [...categories].map(([name, amount]) => ({ name, amount: fromCents(amount) }))
            .sort((left, right) => right.amount - left.amount),
        dailyTrend: [...days].sort(([left], [right]) => left.localeCompare(right))
            .map(([date, amount]) => ({ date, amount: fromCents(amount) })),
        branchComparison: [...branches].map(([name, amount]) => ({ name, amount: fromCents(amount) }))
            .sort((left, right) => right.amount - left.amount),
        paymentMethodBreakdown: [...methodTotals].map(([paymentMethod, amount]) => ({
            paymentMethod,
            amount: fromCents(amount),
        })),
    };
}

function periodFor(date, type) {
    if (type === 'daily') return date;
    if (type === 'weekly') {
        const value = new Date(`${date}T00:00:00.000Z`);
        const day = value.getUTCDay() || 7;
        value.setUTCDate(value.getUTCDate() - day + 1);
        return value.toISOString().slice(0, 10);
    }
    if (type === 'monthly') return date.slice(0, 7);
    if (type === 'quarterly') {
        const month = Number(date.slice(5, 7));
        return `${date.slice(0, 4)}-Q${Math.ceil(month / 3)}`;
    }
    if (type === 'half_yearly') return `${date.slice(0, 4)}-H${Number(date.slice(5, 7)) <= 6 ? '1' : '2'}`;
    if (type === 'yearly') return date.slice(0, 4);
    return null;
}

function groupExpenses(rows, type) {
    const groups = new Map();
    for (const expense of rows) {
        let label;
        if (['daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly'].includes(type)) {
            label = periodFor(expense.expenseDate, type);
        } else if (type === 'category') {
            label = expense.expenseCategory?.name || expense.category || 'Uncategorized';
        } else if (type === 'employee') {
            label = [expense.creator?.firstName, expense.creator?.lastName].filter(Boolean).join(' ') || expense.createdBy;
        } else if (type === 'vendor') {
            label = expense.paidTo || expense.vendor?.name || 'Unspecified';
        } else if (type === 'branch_comparison' || type === 'consolidated') {
            label = expense.branch?.name || expense.branchId;
        }
        if (!label) continue;
        const current = groups.get(label) || { label, count: 0, amount: 0 };
        current.count += 1;
        if (expense.approvalStatus === 'approved') current.amount += cents(expense.amount);
        groups.set(label, current);
    }
    return [...groups.values()].map((group) => ({ ...group, amount: fromCents(group.amount) }))
        .sort((left, right) => right.amount - left.amount);
}

export async function getExpenseReport(query, branchId) {
    const type = query.type || 'daily';
    const validTypes = new Set([
        'daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly',
        'category', 'employee', 'vendor', 'payment_method', 'pending', 'unpaid',
        'branch_comparison', 'consolidated', 'audit',
    ]);
    if (!validTypes.has(type)) fail(400, 'type is not a supported expense report.', 'VALIDATION_ERROR');
    if (type === 'branch_comparison' || type === 'consolidated') {
        if (query.requestedByRole !== 'admin') fail(403, 'Only Admin can view consolidated branch reports.', 'EXPENSE_ACCESS_DENIED');
    }
    const where = buildExpenseWhere(query, branchId);
    if (type === 'pending') where.approvalStatus = 'pending_approval';
    if (type === 'unpaid') {
        where.approvalStatus = 'approved';
        where.paymentStatus = { [Op.in]: ['unpaid', 'partially_paid'] };
    }
    if (type === 'audit') {
        const auditWhere = branchWhere(branchId);
        if (query.from || query.to) {
            auditWhere.createdAt = {
                ...(query.from ? { [Op.gte]: new Date(`${query.from}T00:00:00.000Z`) } : {}),
                ...(query.to ? { [Op.lte]: new Date(`${query.to}T23:59:59.999Z`) } : {}),
            };
        }
        const logs = await ExpenseAuditLog.findAll({
            where: auditWhere,
            include: [
                { association: 'actor', attributes: ['id', 'firstName', 'lastName', 'role'], required: false },
                { association: 'expense', attributes: ['id', 'expenseNumber', 'expenseName', 'amount', 'expenseDate'], required: false },
            ],
            order: [['createdAt', 'DESC']],
            limit: MAX_REPORT_ROWS,
        });
        return { type, summary: { entries: logs.length }, rows: logs.map(plain), groups: [] };
    }
    if (type === 'payment_method') {
        const paymentWhere = branchWhere(branchId);
        if (query.from || query.to) {
            paymentWhere.paidAt = {
                ...(query.from ? { [Op.gte]: new Date(`${query.from}T00:00:00.000Z`) } : {}),
                ...(query.to ? { [Op.lte]: new Date(`${query.to}T23:59:59.999Z`) } : {}),
            };
        }
        paymentWhere.status = 'completed';
        const payments = await ExpensePayment.findAll({
            where: paymentWhere,
            include: [{
                model: OperatingExpense,
                as: 'expense',
                where: { approvalStatus: 'approved' },
                include: expenseIncludes,
                required: true,
            }],
            order: [['paidAt', 'DESC']],
            limit: MAX_REPORT_ROWS,
        });
        const grouped = new Map();
        for (const paymentRow of payments) {
            const payment = plain(paymentRow);
            const key = payment.paymentMethod;
            grouped.set(key, (grouped.get(key) || 0) + cents(payment.amount));
        }
        const groups = [...grouped].map(([label, amount]) => ({ label, amount: fromCents(amount) }));
        return {
            type,
            summary: { paymentCount: payments.length, paidAmount: fromCents(payments.reduce((sum, row) => sum + cents(row.amount), 0)) },
            rows: payments.map(plain),
            groups,
        };
    }
    const expenses = await OperatingExpense.findAll({
        where,
        include: expenseIncludes,
        order: [['expenseDate', 'DESC'], ['createdAt', 'DESC']],
        limit: MAX_REPORT_ROWS,
    });
    const totals = await getPaymentTotalsForRows(expenses);
    const rows = addPaidAmounts(expenses, totals);
    const approvedAmount = rows.reduce((sum, expense) =>
        sum + (expense.approvalStatus === 'approved' ? cents(expense.amount) : 0), 0);
    const paidAmount = rows.reduce((sum, expense) => sum + (totals.get(expense.id) || 0), 0);
    return {
        type,
        summary: {
            entries: rows.length,
            approvedAmount: fromCents(approvedAmount),
            paidAmount: fromCents(paidAmount),
            outstandingAmount: fromCents(Math.max(0, approvedAmount - paidAmount)),
            pendingApprovalAmount: fromCents(rows
                .filter((expense) => expense.approvalStatus === 'pending_approval')
                .reduce((sum, expense) => sum + cents(expense.amount), 0)),
        },
        rows,
        groups: groupExpenses(rows, type),
    };
}

export async function getExpenseSettings(branchId) {
    if (branchId) {
        const [settings, branch] = await Promise.all([
            BranchExpenseSetting.findOne({ where: { branchId } }),
            Branch.findByPk(branchId, { attributes: ['id', 'name', 'code'] }),
        ]);
        if (!branch) fail(404, 'Branch not found.', 'BRANCH_NOT_FOUND');
        return settings || { branchId, perExpenseLimit: 0, dailyLimit: 0, receiptRequiredAbove: null, branch };
    }
    return BranchExpenseSetting.findAll({
        include: [{ model: Branch, attributes: ['id', 'name', 'code'], required: true }],
        order: [[Branch, 'name', 'ASC']],
    });
}

export async function updateExpenseSettings(branchId, input, actorId) {
    const branch = await Branch.findByPk(branchId);
    if (!branch) fail(404, 'Branch not found.', 'BRANCH_NOT_FOUND');
    const [settings] = await BranchExpenseSetting.findOrCreate({
        where: { branchId },
        defaults: { branchId },
    });
    await settings.update({ ...input, updatedBy: actorId });
    return settings;
}
