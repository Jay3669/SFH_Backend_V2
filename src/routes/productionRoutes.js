import express from 'express';
import {
    archiveRecipeController,
    approveProductionClosingController,
    cancelProductionController,
    confirmProductionController,
    completeProductionSaleController,
    applyAdminBillCorrectionController,
    createMenuItemController,
    createBillCorrectionRequestController,
    decideBillCorrectionController,
    createRecipeController,
    createRecipeVersionController,
    getProductionRecordController,
    getProductionSaleDetailsController,
    financialProductionReportController,
    getProductionClosingController,
    getRecipeController,
    listMenuItemsController,
    listProductionRecordsController,
    listPendingProductionClosingsController,
    listProductionSalesController,
    listBillCorrectionsController,
    listProductionStockItemsController,
    listRecipesController,
    previewProductionController,
    productionAvailabilityController,
    productionReportController,
    rejectProductionClosingController,
    reopenProductionClosingController,
    saveProductionClosingDraftController,
    submitProductionClosingController,
    operatingExpensesController,
    updateMenuItemController,
    updateProductionYieldController,
    settleBillCorrectionController,
} from '../controllers/productionController.js';
import { authenticateToken, authorizePermission, authorizeRole } from '../middleware/auth.js';

const router = express.Router();

router.use('/admin/production', authenticateToken);

router.get('/admin/production/menu-items', authorizePermission('menu:read'), listMenuItemsController);
router.post('/admin/production/menu-items', authorizePermission('menu:create'), createMenuItemController);
router.patch('/admin/production/menu-items/:menuItemId', authorizePermission('menu:update'), updateMenuItemController);
router.get('/admin/production/stock-items', authorizePermission('recipes:read'), listProductionStockItemsController);

router.get('/admin/production/recipes', authorizePermission('recipes:read'), listRecipesController);
router.post('/admin/production/recipes', authorizePermission('recipes:create'), createRecipeController);
router.get('/admin/production/recipes/:recipeId', authorizePermission('recipes:read'), getRecipeController);
router.post('/admin/production/recipes/:recipeId/versions', authorizePermission('recipes:update'), createRecipeVersionController);
router.patch('/admin/production/recipes/:recipeId/archive', authorizePermission('recipes:archive'), archiveRecipeController);

router.get('/admin/production/reports', authorizePermission('production:reports:read'), productionReportController);
router.get('/admin/production/financial-reports', authorizePermission('production:reports:read'), financialProductionReportController);
router.get('/admin/production/expenses', authorizePermission('production:reports:read'), operatingExpensesController);
router.post('/admin/production/expenses', authorizePermission('production:expenses:manage'), operatingExpensesController);
router.get('/admin/production/availability', authorizePermission('production:pos:read'), productionAvailabilityController);
router.get('/admin/production/daily-closing', authorizeRole(['admin', 'manager']), getProductionClosingController);
router.put('/admin/production/daily-closing/draft', authorizeRole('manager'), saveProductionClosingDraftController);
router.post('/admin/production/daily-closing/submit', authorizeRole('manager'), submitProductionClosingController);
router.get('/admin/production/closing-approvals', authorizeRole('admin'), listPendingProductionClosingsController);
router.post('/admin/production/closing-approvals/approve', authorizeRole('admin'), approveProductionClosingController);
router.post('/admin/production/closing-approvals/reject', authorizeRole('admin'), rejectProductionClosingController);
router.post('/admin/production/closing-approvals/reopen', authorizeRole('admin'), reopenProductionClosingController);
router.post('/admin/production/sales', authorizePermission('production:pos:checkout'), completeProductionSaleController);
router.get('/admin/production/sales', authorizePermission('production:pos:read'), authorizeRole(['admin', 'manager']), listProductionSalesController);
router.get('/admin/production/sales/:saleId', authorizePermission('production:pos:read'), authorizeRole(['admin', 'manager']), getProductionSaleDetailsController);
router.get('/admin/production/sale-corrections', authorizeRole('admin'), listBillCorrectionsController);
router.post('/admin/production/sales/:saleId/corrections', authorizeRole('manager'), createBillCorrectionRequestController);
router.post('/admin/production/sales/:saleId/corrections/direct', authorizeRole('admin'), applyAdminBillCorrectionController);
router.post('/admin/production/sale-corrections/:correctionId/decision', authorizeRole('admin'), decideBillCorrectionController);
router.post('/admin/production/sale-corrections/:correctionId/settle', authorizeRole('admin'), settleBillCorrectionController);
router.post('/admin/production/preview', authorizePermission('production:preview'), previewProductionController);
router.get('/admin/production/records', authorizePermission('production:read'), listProductionRecordsController);
router.post('/admin/production/records', authorizePermission('production:create'), confirmProductionController);
router.get('/admin/production/records/:productionId', authorizePermission('production:read'), getProductionRecordController);
router.patch('/admin/production/records/:productionId/yield', authorizePermission('production:update'), updateProductionYieldController);
router.post('/admin/production/records/:productionId/cancel', authorizePermission('production:cancel'), cancelProductionController);

export default router;
