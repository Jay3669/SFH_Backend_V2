import express from 'express';
import {
    additionalFloatController,
    cashAdjustmentController,
    cashAdjustmentDecisionController,
    cashDrawerRecipientsController,
    cashDrawerReportController,
    cashDrawerSessionController,
    cashHandoverConfirmationController,
    closeCashDrawerController,
    openCashDrawerController,
    verifyCashDrawerController,
} from '../controllers/cashDrawerController.js';
import { authenticateToken, authorizeAdmin, authorizeRole } from '../middleware/auth.js';

const router = express.Router();
router.use('/admin/cash-drawer', authenticateToken, authorizeRole(['admin', 'manager', 'cashier', 'employee']));
router.get('/admin/cash-drawer/recipients', cashDrawerRecipientsController);
router.get('/admin/cash-drawer/session', cashDrawerSessionController);
router.get('/admin/cash-drawer/reports', cashDrawerReportController);
router.post('/admin/cash-drawer/open', authorizeRole(['admin', 'manager']), openCashDrawerController);
router.post('/admin/cash-drawer/additional-float', authorizeRole(['admin', 'manager']), additionalFloatController);
router.post('/admin/cash-drawer/:drawerId/close', authorizeRole(['admin', 'manager']), closeCashDrawerController);
router.post('/admin/cash-drawer/:drawerId/adjustments', authorizeRole(['admin', 'manager']), cashAdjustmentController);
router.post('/admin/cash-drawer/adjustments/:adjustmentId/decision', authorizeRole(['admin', 'manager']), cashAdjustmentDecisionController);
router.post('/admin/cash-drawer/handovers/:handoverId/confirm', cashHandoverConfirmationController);
router.post('/admin/cash-drawer/:drawerId/verify', authorizeAdmin, verifyCashDrawerController);

export default router;