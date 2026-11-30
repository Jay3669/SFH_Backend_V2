import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import CashDrawer from './cashDrawer.model.js';
import User from './user.model.js';

const CashDrawerAdjustment = sequelize.define('cash_drawer_adjustments', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    cashDrawerId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'cash_drawer_id',
        references: { model: CashDrawer, key: 'id' },
        onDelete: 'RESTRICT',
    },
    direction: { type: DataTypes.STRING(8), allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    reason: { type: DataTypes.STRING(500), allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'pending' },
    requestedByUserId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'requested_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    reviewedByUserId: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'reviewed_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    reviewedAt: { type: DataTypes.DATE, allowNull: true, field: 'reviewed_at' },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'cash_drawer_adjustments',
});

export default CashDrawerAdjustment;