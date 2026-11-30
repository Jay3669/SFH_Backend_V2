import multer from 'multer';
import Branch from '../models/branch.model.js';
import { BAD_REQUEST, CONFLICT, CREATED, FORBIDDEN, NOT_FOUND, OPERATION_SUCCESS } from '../function/response.js';
import {
    ExpenseServiceError,
    addExpenseAttachment,
    adminOverrideExpense,
    cancelExpense,
    createExpense,
    createExpenseCategory,
    createExpenseVendor,
    decideExpense,
    deleteExpenseCategory,
    getExpense,
    getExpenseAttachment,
    getExpenseAuditHistory,
    getExpenseDashboard,
    getExpenseReport,
    getExpenseSettings,
    listExpenseCategories,
    listExpenseVendors,
    listExpenses,
    recordExpensePayment,
    reverseExpensePayment,
    submitExpense,
    updateExpense,
    updateExpenseCategory,
    updateExpenseSettings,
    updateExpenseVendor,
} from '../services/expenseService.js';
import {
    isValidExpenseUuid,
    validateBranchExpenseSettings,
    validateExpenseCategoryInput,
    validateExpenseInput,
    validateExpensePaymentInput,
    validateExpenseReason,
    validateExpenseVendorInput,
} from '../validators/expenseValidator.js';

const FILE_LIMIT = 8 * 1024 * 1024;
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: FILE_LIMIT, files: 1 },
    fileFilter: (req, file, callback) => {
        const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
        if (!allowed.has(file.mimetype)) {
            const error = new Error('Receipt must be a JPEG, PNG, WebP image, or PDF.');
            error.statusCode = 400;
            return callback(error);
        }
        return callback(null, true);
    },
});

const asyncHandler = (handler) => async (req, res, next) => {
    try {
        await handler(req, res, next);
    } catch (error) {
        if (error instanceof ExpenseServiceError) {
            if (error.statusCode === 404) return res.status(404).json(NOT_FOUND(error.message, { code: error.code }));
            if (error.statusCode === 403) return res.status(403).json(FORBIDDEN(error.message, { code: error.code }));
            if (error.statusCode === 409) return res.status(409).json(CONFLICT(error.message, { code: error.code }));
            return res.status(error.statusCode).json(BAD_REQUEST(error.message, { code: error.code }));
        }
        return next(error);
    }
};

const parseReceipt = (req, res, next) => {
    upload.single('receipt')(req, res, (error) => {
        if (!error) return next();
        if (error instanceof multer.MulterError) {
            const statusCode = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
            return res.status(statusCode).json(BAD_REQUEST(
                error.code === 'LIMIT_FILE_SIZE'
                    ? 'Receipt files must be 8 MB or smaller.'
                    : 'Only one receipt file can be uploaded at a time.',
            ));
        }
        if (error.statusCode === 400) return res.status(400).json(BAD_REQUEST(error.message));
        return next(error);
    });
};

async function resolveBranch(req, requestedBranchId, { required = false } = {}) {
    const headerBranchId = req.get('X-Branch-Id')?.trim();
    const requested = requestedBranchId === undefined ? headerBranchId : requestedBranchId;
    if (requested === 'all' && req.user.role === 'admin') {
        if (required) throw new ExpenseServiceError(400, 'A branch must be selected.', 'BRANCH_REQUIRED');
        return null;
    }
    if (requested && !isValidExpenseUuid(requested)) {
        throw new ExpenseServiceError(400, 'branchId must be a valid branch identifier.', 'VALIDATION_ERROR');
    }
    if (req.user.role !== 'admin') {
        const assignedBranchId = req.user.branchId;
        if (!assignedBranchId) throw new ExpenseServiceError(403, 'Your account is not assigned to a branch.', 'BRANCH_NOT_ASSIGNED');
        if (requested && requested !== assignedBranchId) {
            throw new ExpenseServiceError(403, 'You cannot access another branch.', 'BRANCH_ACCESS_DENIED');
        }
        return assignedBranchId;
    }
    const branchId = requested || null;
    if (!branchId) {
        if (required) throw new ExpenseServiceError(400, 'A branch must be selected.', 'BRANCH_REQUIRED');
        return null;
    }
    if (!await Branch.findByPk(branchId)) throw new ExpenseServiceError(404, 'Branch not found.', 'BRANCH_NOT_FOUND');
    return branchId;
}

function validationValue(result, res) {
    if (result.error) {
        res.status(400).json(BAD_REQUEST(result.error));
        return null;
    }
    return result.value;
}

export const expenseReceiptParser = parseReceipt;

export const listExpenseCategoriesController = asyncHandler(async (req, res) => {
    const branchId = await resolveBranch(req, req.query.branchId);
    const includeInactive = req.user.role === 'admin' && req.query.includeInactive === 'true';
    const categories = await listExpenseCategories(branchId, includeInactive);
    return res.status(200).json(OPERATION_SUCCESS('Expense categories loaded.', categories));
});

export const createExpenseCategoryController = asyncHandler(async (req, res) => {
    const value = validationValue(validateExpenseCategoryInput(req.body), res);
    if (!value) return;
    const branchId = await resolveBranch(req, value.branchId);
    const category = await createExpenseCategory(value, req.user.id, branchId);
    return res.status(201).json(CREATED('Expense category created.', category));
});

export const updateExpenseCategoryController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.categoryId)) return res.status(400).json(BAD_REQUEST('categoryId must be a valid UUID.'));
    const value = validationValue(validateExpenseCategoryInput(req.body, { partial: true }), res);
    if (!value) return;
    const category = await updateExpenseCategory(req.params.categoryId, value);
    return res.status(200).json(OPERATION_SUCCESS('Expense category updated.', category));
});

export const deleteExpenseCategoryController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.categoryId)) return res.status(400).json(BAD_REQUEST('categoryId must be a valid UUID.'));
    const result = await deleteExpenseCategory(req.params.categoryId);
    return res.status(200).json(OPERATION_SUCCESS('Expense category deleted.', result));
});

export const listExpenseVendorsController = asyncHandler(async (req, res) => {
    const branchId = await resolveBranch(req, req.query.branchId);
    const includeInactive = req.user.role === 'admin' && req.query.includeInactive === 'true';
    const vendors = await listExpenseVendors(branchId, includeInactive);
    return res.status(200).json(OPERATION_SUCCESS('Expense vendors loaded.', vendors));
});

export const createExpenseVendorController = asyncHandler(async (req, res) => {
    const value = validationValue(validateExpenseVendorInput(req.body), res);
    if (!value) return;
    const branchId = await resolveBranch(req, value.branchId, { required: true });
    const vendor = await createExpenseVendor(value, branchId, req.user.id);
    return res.status(201).json(CREATED('Expense vendor created.', vendor));
});

export const updateExpenseVendorController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.vendorId)) return res.status(400).json(BAD_REQUEST('vendorId must be a valid UUID.'));
    const value = validationValue(validateExpenseVendorInput(req.body, { partial: true }), res);
    if (!value) return;
    const branchId = await resolveBranch(req, value.branchId);
    const vendor = await updateExpenseVendor(req.params.vendorId, branchId, value);
    return res.status(200).json(OPERATION_SUCCESS('Expense vendor updated.', vendor));
});

export const listExpensesController = asyncHandler(async (req, res) => {
    const branchId = await resolveBranch(req, req.query.branchId);
    const result = await listExpenses(req.query, branchId);
    return res.status(200).json(OPERATION_SUCCESS('Expenses loaded.', result.rows, result.pagination));
});

export const getExpenseController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const branchId = await resolveBranch(req, req.query.branchId);
    const expense = await getExpense(req.params.expenseId, branchId);
    return res.status(200).json(OPERATION_SUCCESS('Expense details loaded.', expense));
});

export const createExpenseController = asyncHandler(async (req, res) => {
    const value = validationValue(validateExpenseInput(req.body), res);
    if (!value) return;
    value.requestKey = value.requestKey || req.get('Idempotency-Key') || undefined;
    if (value.requestKey && !isValidExpenseUuid(value.requestKey)) {
        return res.status(400).json(BAD_REQUEST('Idempotency-Key must be a valid UUID.'));
    }
    const branchId = await resolveBranch(req, value.branchId, { required: true });
    const expense = await createExpense(value, branchId, req.user.id, req.user.role, req.file);
    return res.status(201).json(CREATED('Expense recorded.', expense));
});

export const updateExpenseController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const value = validationValue(validateExpenseInput(req.body), res);
    if (!value) return;
    const branchId = await resolveBranch(req, value.branchId);
    const expense = await updateExpense(req.params.expenseId, value, branchId, req.user.id, req.user.role, req.file);
    return res.status(200).json(OPERATION_SUCCESS('Draft expense updated.', expense));
});

export const submitExpenseController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const branchId = await resolveBranch(req, req.body.branchId);
    const expense = await submitExpense(req.params.expenseId, branchId, req.user.id, req.user.role);
    return res.status(200).json(OPERATION_SUCCESS('Expense submitted for approval.', expense));
});

export const decideExpenseController = (decision) => asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const validation = validateExpenseReason(req.body, { required: decision === 'rejected' });
    if (validation.error) {
        validationValue(validation, res);
        return;
    }
    const branchId = await resolveBranch(req, req.body.branchId);
    const expense = await decideExpense(req.params.expenseId, branchId, req.user.id, req.user.role, decision, validation.value || '');
    return res.status(200).json(OPERATION_SUCCESS(`Expense ${decision}.`, expense));
});

export const adminOverrideExpenseController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const reason = validationValue(validateExpenseReason(req.body), res);
    if (!reason) return;
    const decision = req.body.decision;
    if (!['approved', 'rejected'].includes(decision)) return res.status(400).json(BAD_REQUEST('decision must be approved or rejected.'));
    const expense = await adminOverrideExpense(req.params.expenseId, req.user.id, decision, reason);
    return res.status(200).json(OPERATION_SUCCESS('Expense approval decision overridden with an audit record.', expense));
});

export const recordExpensePaymentController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const value = validationValue(validateExpensePaymentInput(req.body), res);
    if (!value) return;
    const requestKey = req.get('Idempotency-Key');
    if (requestKey && !isValidExpenseUuid(requestKey)) return res.status(400).json(BAD_REQUEST('Idempotency-Key must be a valid UUID.'));
    const branchId = await resolveBranch(req, req.body.branchId);
    const expense = await recordExpensePayment(req.params.expenseId, branchId, req.user.id, value, requestKey);
    return res.status(201).json(CREATED('Expense payment recorded.', expense));
});

export const reverseExpensePaymentController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId) || !isValidExpenseUuid(req.params.paymentId)) {
        return res.status(400).json(BAD_REQUEST('expenseId and paymentId must be valid UUIDs.'));
    }
    const reason = validationValue(validateExpenseReason(req.body), res);
    if (!reason) return;
    const branchId = await resolveBranch(req, req.body.branchId);
    const expense = await reverseExpensePayment(
        req.params.expenseId,
        req.params.paymentId,
        branchId,
        req.user.id,
        reason,
    );
    return res.status(200).json(OPERATION_SUCCESS('Expense payment reversed.', expense));
});

export const cancelExpenseController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const reason = validationValue(validateExpenseReason(req.body), res);
    if (!reason) return;
    const branchId = await resolveBranch(req, req.body.branchId);
    const expense = await cancelExpense(req.params.expenseId, branchId, req.user.id, reason);
    return res.status(200).json(OPERATION_SUCCESS('Expense cancelled and financial entries reversed.', expense));
});

export const addExpenseAttachmentController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const branchId = await resolveBranch(req, req.body.branchId);
    const expense = await addExpenseAttachment(
        req.params.expenseId,
        branchId,
        req.user.id,
        req.user.role,
        req.file,
    );
    return res.status(201).json(CREATED('Receipt attached to expense.', expense));
});

export const downloadExpenseAttachmentController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId) || !isValidExpenseUuid(req.params.attachmentId)) {
        return res.status(400).json(BAD_REQUEST('expenseId and attachmentId must be valid UUIDs.'));
    }
    const branchId = await resolveBranch(req, req.query.branchId);
    const attachment = await getExpenseAttachment(req.params.expenseId, req.params.attachmentId, branchId);
    const name = attachment.fileName.replace(/["\\\r\n]/g, '_');
    res.set('Content-Type', attachment.mimeType);
    res.set('Content-Length', String(attachment.fileSize));
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    res.set('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(attachment.fileData);
});

export const expenseAuditHistoryController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.expenseId)) return res.status(400).json(BAD_REQUEST('expenseId must be a valid UUID.'));
    const branchId = await resolveBranch(req, req.query.branchId);
    const history = await getExpenseAuditHistory(req.params.expenseId, branchId);
    return res.status(200).json(OPERATION_SUCCESS('Expense audit history loaded.', history));
});

export const expenseDashboardController = asyncHandler(async (req, res) => {
    const branchId = await resolveBranch(req, req.query.branchId);
    const dashboard = await getExpenseDashboard(req.query, branchId);
    return res.status(200).json(OPERATION_SUCCESS('Expense dashboard loaded.', dashboard));
});

export const expenseReportController = asyncHandler(async (req, res) => {
    const requestedBranch = req.query.type === 'consolidated' || req.query.type === 'branch_comparison'
        ? (req.query.branchId || 'all')
        : req.query.branchId;
    const branchId = await resolveBranch(req, requestedBranch);
    const report = await getExpenseReport({ ...req.query, requestedByRole: req.user.role }, branchId);
    return res.status(200).json(OPERATION_SUCCESS('Expense report loaded.', report));
});

export const getExpenseSettingsController = asyncHandler(async (req, res) => {
    const branchId = await resolveBranch(req, req.query.branchId);
    const settings = await getExpenseSettings(branchId);
    return res.status(200).json(OPERATION_SUCCESS('Expense settings loaded.', settings));
});

export const updateExpenseSettingsController = asyncHandler(async (req, res) => {
    if (!isValidExpenseUuid(req.params.branchId)) return res.status(400).json(BAD_REQUEST('branchId must be a valid UUID.'));
    const value = validationValue(validateBranchExpenseSettings(req.body), res);
    if (!value) return;
    const settings = await updateExpenseSettings(req.params.branchId, value, req.user.id);
    return res.status(200).json(OPERATION_SUCCESS('Branch expense settings updated.', settings));
});
