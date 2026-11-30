import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import User from './user.model.js';

const BranchExpenseSetting = sequelize.define('branch_expense_settings', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        unique: true,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    perExpenseLimit: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'per_expense_limit',
    },
    dailyLimit: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'daily_limit',
    },
    receiptRequiredAbove: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: true,
        field: 'receipt_required_above',
    },
    updatedBy: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'updated_by',
        references: { model: User, key: 'id' },
        onDelete: 'SET NULL',
    },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'branch_expense_settings',
});

export default BranchExpenseSetting;
