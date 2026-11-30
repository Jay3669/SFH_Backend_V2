import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import ProductionSale from './productionSale.model.js';
import User from './user.model.js';

const ProductionSaleCorrection = sequelize.define('production_sale_corrections', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    saleId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'sale_id',
        references: { model: ProductionSale, key: 'id' },
        onDelete: 'RESTRICT',
    },
    source: { type: DataTypes.STRING(24), allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'pending' },
    reason: { type: DataTypes.STRING(500), allowNull: false },
    reviewNote: { type: DataTypes.STRING(500), allowNull: true, field: 'review_note' },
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
    originalSnapshot: { type: DataTypes.JSONB, allowNull: false, field: 'original_snapshot' },
    requestedChanges: { type: DataTypes.JSONB, allowNull: false, field: 'requested_changes' },
    appliedChanges: { type: DataTypes.JSONB, allowNull: true, field: 'applied_changes' },
    finalSnapshot: { type: DataTypes.JSONB, allowNull: true, field: 'final_snapshot' },
    paymentChanges: { type: DataTypes.JSONB, allowNull: false, defaultValue: [], field: 'payment_changes' },
    settlementStatus: {
        type: DataTypes.STRING(16),
        allowNull: false,
        defaultValue: 'not_required',
        field: 'settlement_status',
    },
    settledByUserId: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'settled_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    settledAt: { type: DataTypes.DATE, allowNull: true, field: 'settled_at' },
    settlementDate: { type: DataTypes.DATEONLY, allowNull: true, field: 'settlement_date' },
    settlementNote: { type: DataTypes.STRING(500), allowNull: true, field: 'settlement_note' },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'production_sale_corrections',
    indexes: [
        { name: 'production_sale_corrections_sale_created_idx', fields: ['sale_id', 'createdAt'] },
        { name: 'production_sale_corrections_branch_status_created_idx', fields: ['branch_id', 'status', 'createdAt'] },
    ],
});

export default ProductionSaleCorrection;
