import { Router } from 'express';
import { authenticateToken, authorizeAdmin, authorizePermission, authorizeRole } from '../middleware/auth.js';
import {
    addExpenseAttachmentController,
    adminOverrideExpenseController,
    cancelExpenseController,
    createExpenseCategoryController,
    createExpenseController,
    createExpenseVendorController,
    decideExpenseController,
    deleteExpenseCategoryController,
    downloadExpenseAttachmentController,
    expenseAuditHistoryController,
    expenseDashboardController,
    expenseReportController,
    getExpenseController,
    getExpenseSettingsController,
    listExpenseCategoriesController,
    listExpenseVendorsController,
    listExpensesController,
    recordExpensePaymentController,
    reverseExpensePaymentController,
    submitExpenseController,
    updateExpenseCategoryController,
    updateExpenseController,
    updateExpenseSettingsController,
    updateExpenseVendorController,
    expenseReceiptParser,
} from '../controllers/expenseController.js';

const router = Router();
const expenseCreators = authorizeRole(['admin', 'manager', 'employee']);
const branchStaff = authorizeRole(['admin', 'manager']);
const canReadExpenses = [expenseCreators, authorizePermission('expenses:read')];
const canCreateExpenses = [expenseCreators, authorizePermission('expenses:create')];
const canManagePayments = [branchStaff, authorizePermission('expenses:payments:manage')];
const canManageVendors = [branchStaff, authorizePermission('expenses:vendors:manage')];

router.use('/admin/expenses', authenticateToken);

router.get('/admin/expenses/categories', ...canReadExpenses, listExpenseCategoriesController);
router.post('/admin/expenses/categories', authorizeAdmin, createExpenseCategoryController);
router.patch('/admin/expenses/categories/:categoryId', authorizeAdmin, updateExpenseCategoryController);
router.delete('/admin/expenses/categories/:categoryId', authorizeAdmin, deleteExpenseCategoryController);

router.get('/admin/expenses/vendors', ...canReadExpenses, listExpenseVendorsController);
router.post('/admin/expenses/vendors', ...canManageVendors, createExpenseVendorController);
router.patch('/admin/expenses/vendors/:vendorId', ...canManageVendors, updateExpenseVendorController);

router.get('/admin/expenses/settings', ...canReadExpenses, getExpenseSettingsController);
router.put('/admin/expenses/settings/:branchId', authorizeAdmin, authorizePermission('expenses:settings:manage'), updateExpenseSettingsController);

router.get('/admin/expenses/dashboard', ...canReadExpenses, expenseDashboardController);
router.get('/admin/expenses/reports', ...canReadExpenses, expenseReportController);
router.get('/admin/expenses', ...canReadExpenses, listExpensesController);
router.post('/admin/expenses', ...canCreateExpenses, expenseReceiptParser, createExpenseController);

router.get('/admin/expenses/:expenseId/audit', ...canReadExpenses, expenseAuditHistoryController);
router.get('/admin/expenses/:expenseId/attachments/:attachmentId', ...canReadExpenses, downloadExpenseAttachmentController);
router.post('/admin/expenses/:expenseId/attachments', ...canCreateExpenses, expenseReceiptParser, addExpenseAttachmentController);
router.post('/admin/expenses/:expenseId/submit', ...canCreateExpenses, submitExpenseController);
router.post('/admin/expenses/:expenseId/approve', branchStaff, authorizePermission('expenses:approve'), decideExpenseController('approved'));
router.post('/admin/expenses/:expenseId/reject', branchStaff, authorizePermission('expenses:approve'), decideExpenseController('rejected'));
router.post('/admin/expenses/:expenseId/admin-override', authorizeAdmin, authorizePermission('expenses:override'), adminOverrideExpenseController);
router.post('/admin/expenses/:expenseId/payments', ...canManagePayments, recordExpensePaymentController);
router.post('/admin/expenses/:expenseId/payments/:paymentId/reverse', ...canManagePayments, reverseExpensePaymentController);
router.post('/admin/expenses/:expenseId/cancel', branchStaff, cancelExpenseController);
router.patch('/admin/expenses/:expenseId', ...canCreateExpenses, expenseReceiptParser, updateExpenseController);
router.get('/admin/expenses/:expenseId', ...canReadExpenses, getExpenseController);

export default router;
