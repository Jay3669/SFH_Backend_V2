import { DataTypes } from 'sequelize';
import Branch from './branch.model.js';
import { StaffProfile } from './staffProfile.model.js';
import User from './user.model.js';
import MenuCategory from './menuCategory.model.js';
import MenuItemGroup from './menuItemGroup.model.js';
import MenuItem from './menuItem.model.js';
import Recipe from './recipes.model.js';
import RecipeVersion from './recipeVersion.model.js';
import RecipeIngredient from './recipeIngredient.model.js';
import StockCategory from './stockCategory.model.js';
import StockItem from './stockItem.model.js';
import StockItemCatalog from './stockItemCatalog.model.js';
import { StockMovement } from './stock.model.js';
import CashDrawer from './cashDrawer.model.js';
import CashDrawerTransaction from './cashDrawerTransaction.model.js';
import CashDrawerDenomination from './cashDrawerDenomination.model.js';
import CashDrawerHandover from './cashDrawerHandover.model.js';
import CashDrawerAdjustment from './cashDrawerAdjustment.model.js';
import BranchDailyExpenseSetting from './branchDailyExpenseSetting.model.js';
import StaffAttendanceRecord from './staffAttendance.model.js';
import ProductionRecord from './productionRecord.model.js';
import ProductionCostDetail from './productionCostDetail.model.js';
import ProductionCancellation from './productionCancellation.model.js';
import ProductionIngredient from './productionIngredient.model.js';
import ProductionSale from './productionSale.model.js';
import ProductionSaleItem from './productionSaleItem.model.js';
import ProductionSaleCorrection from './productionSaleCorrection.model.js';
import ProductionDay from './productionDay.model.js';
import ProductionDayItem from './productionDayItem.model.js';
import ProductionDayClosingEvent from './productionDayClosingEvent.model.js';
import ProductionCarryForward from './productionCarryForward.model.js';
import ProductionRecovery from './productionRecovery.model.js';
import OperatingExpense from './operatingExpense.model.js';
import ExpenseCategory from './expenseCategory.model.js';
import ExpenseVendor from './expenseVendor.model.js';
import ExpensePayment from './expensePayment.model.js';
import ExpenseApproval from './expenseApproval.model.js';
import ExpenseAttachment from './expenseAttachment.model.js';
import ExpenseAuditLog from './expenseAuditLog.model.js';
import BranchExpenseSetting from './branchExpenseSetting.model.js';
import {
    BranchInvestmentCollection,
    BranchInvestmentSetting,
} from './branchInvestment.model.js';
import {
    StaffRoleAssignment,
    StaffActivityLog,
    initializeStaffRoleAssociations,
} from './staffRole.model.js';
import { applyBranchScope, getBranchId } from '../utils/branchContext.js';

const branchScopedModels = [
    MenuItemGroup,
    MenuItem,
    Recipe,
    RecipeVersion,
    RecipeIngredient,
    StockItem,
    StockMovement,
    ProductionRecord,
    ProductionCostDetail,
    ProductionCancellation,
    ProductionIngredient,
    ProductionRecovery,
    ProductionSale,
    ProductionSaleItem,
    ProductionSaleCorrection,
    ProductionDay,
    ProductionDayItem,
    ProductionDayClosingEvent,
    ProductionCarryForward,
    OperatingExpense,
    ExpenseVendor,
    ExpensePayment,
    ExpenseApproval,
    ExpenseAttachment,
    ExpenseAuditLog,
    BranchExpenseSetting,
    BranchInvestmentSetting,
    BranchInvestmentCollection,
    CashDrawer,
    CashDrawerTransaction,
    CashDrawerDenomination,
    CashDrawerHandover,
    CashDrawerAdjustment,
    BranchDailyExpenseSetting,
    StaffAttendanceRecord,
    StaffProfile,
    StaffRoleAssignment,
    StaffActivityLog,
];

function initializeBranchScope() {
    for (const model of branchScopedModels) {
        if (!model.rawAttributes.branchId) {
            model.rawAttributes.branchId = {
                type: DataTypes.UUID,
                allowNull: false,
                primaryKey: model === ProductionDay,
                field: 'branch_id',
                references: { model: Branch.getTableName(), key: 'id' },
                onDelete: 'RESTRICT',
            };
            model.refreshAttributes();
        }

        model.addHook('beforeFind', (options) => applyBranchScope(options, model));
        model.addHook('beforeCount', (options) => applyBranchScope(options, model));
        model.addHook('beforeBulkUpdate', (options) => {
            applyBranchScope(options, model);
            if (options.attributes) delete options.attributes.branchId;
        });
        model.addHook('beforeBulkDestroy', (options) => applyBranchScope(options, model));
        model.addHook('beforeValidate', (instance) => {
            const branchId = getBranchId();
            if (branchId) instance.branchId = branchId;
        });
        model.addHook('beforeBulkCreate', (instances) => {
            const branchId = getBranchId();
            if (branchId) instances.forEach((instance) => { instance.branchId = branchId; });
        });
    }
}

export function initializeAssociations() {
    initializeBranchScope();
    MenuCategory.hasMany(MenuItem, { foreignKey: 'categoryId', as: 'menuItems' });
    MenuItem.belongsTo(MenuCategory, { foreignKey: 'categoryId', as: 'menuCategory' });
    MenuItemGroup.hasMany(MenuItem, { foreignKey: 'groupId', as: 'variants' });
    MenuItem.belongsTo(MenuItemGroup, { foreignKey: 'groupId', as: 'group' });
    MenuItem.hasOne(Recipe, { foreignKey: 'menuItemId', as: 'recipe' });
    Recipe.belongsTo(MenuItem, { foreignKey: 'menuItemId', as: 'menuItem' });

    Recipe.hasMany(RecipeVersion, { foreignKey: 'recipeId', as: 'versions' });
    RecipeVersion.belongsTo(Recipe, { foreignKey: 'recipeId', as: 'recipe' });
    RecipeVersion.hasMany(RecipeIngredient, { foreignKey: 'recipeVersionId', as: 'ingredients' });
    RecipeIngredient.belongsTo(RecipeVersion, { foreignKey: 'recipeVersionId', as: 'recipeVersion' });
    RecipeIngredient.belongsTo(StockItem, { foreignKey: 'stockItemId', as: 'stockItem' });

    StockCategory.hasMany(StockItem, { foreignKey: 'categoryId', as: 'items' });
    StockItem.belongsTo(StockCategory, { foreignKey: 'categoryId', as: 'stockCategory' });
    StockItemCatalog.hasMany(StockItem, { foreignKey: 'catalogId', as: 'branchItems' });
    StockItem.belongsTo(StockItemCatalog, { foreignKey: 'catalogId', as: 'catalogItem' });
    StockMovement.belongsTo(StockItem, { foreignKey: 'stockItemId', as: 'item' });

    ProductionRecord.belongsTo(MenuItem, { foreignKey: 'menuItemId', as: 'menuItem' });
    ProductionRecord.belongsTo(RecipeVersion, { foreignKey: 'recipeVersionId', as: 'recipeVersion' });
    ProductionRecord.belongsTo(User, { foreignKey: 'preparedBy', as: 'preparedByUser' });
    ProductionRecord.hasMany(ProductionIngredient, { foreignKey: 'productionRecordId', as: 'ingredients' });
    ProductionRecord.hasMany(ProductionCostDetail, { foreignKey: 'productionRecordId', as: 'additionalCosts' });
    ProductionRecord.hasOne(ProductionCancellation, { foreignKey: 'productionRecordId', as: 'cancellation' });
    ProductionIngredient.belongsTo(StockItem, { foreignKey: 'stockItemId', as: 'stockItem' });
    ProductionCancellation.hasMany(ProductionRecovery, { foreignKey: 'cancellationId', as: 'recoveries' });
    ProductionRecovery.belongsTo(ProductionIngredient, { foreignKey: 'productionIngredientId', as: 'productionIngredient' });

    ProductionDay.belongsTo(User, { foreignKey: 'closedBy', as: 'closedByUser' });
    ProductionDay.hasMany(ProductionDayItem, {
        foreignKey: 'productionDate',
        sourceKey: 'productionDate',
        as: 'items',
        constraints: false,
    });
    ProductionDay.hasMany(ProductionDayClosingEvent, {
        foreignKey: 'productionDate',
        sourceKey: 'productionDate',
        as: 'closingEvents',
        constraints: false,
    });
    ProductionCarryForward.belongsTo(ProductionRecord, { foreignKey: 'productionRecordId', as: 'productionRecord' });
    ProductionSale.hasMany(ProductionSaleItem, { foreignKey: 'saleId', as: 'items' });
    ProductionSaleItem.belongsTo(ProductionSale, { foreignKey: 'saleId', as: 'sale' });
    ProductionSale.hasMany(ProductionSaleCorrection, { foreignKey: 'saleId', as: 'corrections' });
    ProductionSaleCorrection.belongsTo(ProductionSale, { foreignKey: 'saleId', as: 'sale' });
    OperatingExpense.belongsTo(ExpenseCategory, { foreignKey: 'categoryId', as: 'expenseCategory' });
    OperatingExpense.belongsTo(ExpenseVendor, { foreignKey: 'vendorId', as: 'vendor' });
    OperatingExpense.belongsTo(Branch, { foreignKey: 'branchId', as: 'branch' });
    OperatingExpense.belongsTo(User, { foreignKey: 'createdBy', as: 'creator' });
    OperatingExpense.belongsTo(User, { foreignKey: 'updatedBy', as: 'updater' });
    OperatingExpense.belongsTo(User, { foreignKey: 'approvedBy', as: 'approver' });
    OperatingExpense.hasMany(ExpensePayment, { foreignKey: 'expenseId', as: 'payments' });
    OperatingExpense.hasMany(ExpenseApproval, { foreignKey: 'expenseId', as: 'approvalHistory' });
    OperatingExpense.hasMany(ExpenseAttachment, { foreignKey: 'expenseId', as: 'attachments' });
    OperatingExpense.hasMany(ExpenseAuditLog, { foreignKey: 'expenseId', as: 'auditLogs' });
    ExpensePayment.belongsTo(User, { foreignKey: 'recordedBy', as: 'recorder' });
    ExpensePayment.belongsTo(OperatingExpense, { foreignKey: 'expenseId', as: 'expense' });
    ExpenseApproval.belongsTo(OperatingExpense, { foreignKey: 'expenseId', as: 'expense' });
    ExpenseApproval.belongsTo(User, { foreignKey: 'actorId', as: 'actor' });
    ExpenseAuditLog.belongsTo(OperatingExpense, { foreignKey: 'expenseId', as: 'expense' });
    ExpenseAuditLog.belongsTo(User, { foreignKey: 'actorId', as: 'actor' });
    ExpenseAttachment.belongsTo(User, { foreignKey: 'uploadedBy', as: 'uploader' });
    BranchExpenseSetting.belongsTo(Branch, { foreignKey: 'branchId' });
    BranchInvestmentSetting.belongsTo(Branch, { foreignKey: 'branchId' });
    BranchInvestmentCollection.belongsTo(Branch, { foreignKey: 'branchId' });
    BranchInvestmentCollection.belongsTo(User, { foreignKey: 'actorUserId', as: 'actor' });
    CashDrawer.hasMany(CashDrawerTransaction, { foreignKey: 'cashDrawerId', as: 'transactions' });
    CashDrawerTransaction.belongsTo(CashDrawer, { foreignKey: 'cashDrawerId', as: 'cashDrawer' });
    CashDrawerTransaction.belongsTo(User, { foreignKey: 'createdByUserId', as: 'createdBy' });
    CashDrawerTransaction.belongsTo(ProductionSale, { foreignKey: 'relatedSaleId', as: 'sale' });
    CashDrawer.hasMany(CashDrawerDenomination, { foreignKey: 'cashDrawerId', as: 'denominations' });
    CashDrawer.hasMany(CashDrawerHandover, { foreignKey: 'cashDrawerId', as: 'handovers' });
    CashDrawerHandover.belongsTo(User, { foreignKey: 'senderUserId', as: 'sender' });
    CashDrawerHandover.belongsTo(User, { foreignKey: 'receiverUserId', as: 'receiver' });
    CashDrawer.hasMany(CashDrawerAdjustment, { foreignKey: 'cashDrawerId', as: 'adjustments' });
    CashDrawerAdjustment.belongsTo(User, { foreignKey: 'requestedByUserId', as: 'requester' });
    CashDrawerAdjustment.belongsTo(User, { foreignKey: 'reviewedByUserId', as: 'reviewer' });
    initializeStaffRoleAssociations();
}

export {
    Branch,
    StaffProfile,
    User,
    MenuCategory,
    MenuItemGroup,
    MenuItem,
    Recipe,
    RecipeVersion,
    RecipeIngredient,
    StockCategory,
    StockItem,
    StockItemCatalog,
    StockMovement,
    ProductionRecord,
    ProductionCostDetail,
    ProductionCancellation,
    ProductionIngredient,
    ProductionRecovery,
    ProductionSale,
    ProductionSaleItem,
    ProductionSaleCorrection,
    ProductionDay,
    ProductionDayItem,
    OperatingExpense,
    ExpenseCategory,
    ExpenseVendor,
    ExpensePayment,
    ExpenseApproval,
    ExpenseAttachment,
    ExpenseAuditLog,
    BranchExpenseSetting,
    BranchInvestmentSetting,
    BranchInvestmentCollection,
    CashDrawer,
    CashDrawerTransaction,
    CashDrawerDenomination,
    CashDrawerHandover,
    CashDrawerAdjustment,
    BranchDailyExpenseSetting,
    StaffAttendanceRecord,
    StaffRoleAssignment,
    StaffActivityLog,
};
