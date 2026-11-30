import express from 'express';
import {
    confirmBranchInvestmentCollectionController,
    readBranchInvestmentReportController,
    readBranchInvestmentSettingsController,
    updateBranchInvestmentSettingsController,
} from '../controllers/branchInvestmentController.js';
import { authenticateToken, authorizeAdmin } from '../middleware/auth.js';

const router = express.Router();

router.use('/admin/branch-investment', authenticateToken, authorizeAdmin);
router.get('/admin/branch-investment/settings', readBranchInvestmentSettingsController);
router.put('/admin/branch-investment/settings', updateBranchInvestmentSettingsController);
router.get('/admin/branch-investment/report', readBranchInvestmentReportController);
router.post('/admin/branch-investment/collections', confirmBranchInvestmentCollectionController);

export default router;
