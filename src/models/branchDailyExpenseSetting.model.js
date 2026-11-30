import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import User from './user.model.js';

const BranchDailyExpenseSetting = sequelize.define('BranchDailyExpenseSetting', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    effectiveFrom: {
        type: DataTypes.DATEONLY,
        allowNull: false,
        field: 'effective_from',
    },
    dailyRent: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'daily_rent',
    },
    dailyElectricityBill: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'daily_electricity_bill',
    },
    dailyMaintenance: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'daily_maintenance',
    },
    createdBy: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'created_by',
        references: { model: User, key: 'id' },
        onDelete: 'SET NULL',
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
    tableName: 'branch_daily_expense_settings',
    freezeTableName: true,
    timestamps: true,
    indexes: [{
        name: 'branch_daily_expense_settings_branch_date_unique',
        unique: true,
        fields: ['branch_id', 'effective_from'],
    }],
});

export default BranchDailyExpenseSetting;
