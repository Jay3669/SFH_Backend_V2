import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import User from './user.model.js';

export const BranchInvestmentSetting = sequelize.define('branch_investment_settings', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        unique: true,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    investmentAmount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'investment_amount',
    },
    collectionPercentage: {
        type: DataTypes.DECIMAL(5, 2),
        allowNull: false,
        defaultValue: 0,
        field: 'collection_percentage',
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
    tableName: 'branch_investment_settings',
});

export const BranchInvestmentCollection = sequelize.define('branch_investment_collections', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    productionDate: {
        type: DataTypes.DATEONLY,
        allowNull: false,
        field: 'production_date',
    },
    netProfit: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        field: 'net_profit',
    },
    collectionPercentage: {
        type: DataTypes.DECIMAL(5, 2),
        allowNull: false,
        field: 'collection_percentage',
    },
    calculatedAmount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        field: 'calculated_amount',
    },
    collectedAmount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        field: 'collected_amount',
    },
    pendingBefore: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        field: 'pending_before',
    },
    pendingAfter: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        field: 'pending_after',
    },
    actorUserId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'actor_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'branch_investment_collections',
    indexes: [
        {
            name: 'branch_investment_collections_branch_date_unique',
            unique: true,
            fields: ['branch_id', 'production_date'],
        },
        {
            name: 'branch_investment_collections_branch_created_idx',
            fields: ['branch_id', 'createdAt'],
        },
    ],
});
