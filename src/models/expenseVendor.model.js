import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import User from './user.model.js';

const ExpenseVendor = sequelize.define('expense_vendors', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    name: { type: DataTypes.STRING(160), allowNull: false },
    contact: { type: DataTypes.STRING(80), allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'is_active' },
    createdBy: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'created_by',
        references: { model: User, key: 'id' },
        onDelete: 'SET NULL',
    },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'expense_vendors',
});

export default ExpenseVendor;
