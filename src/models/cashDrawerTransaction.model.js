import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import CashDrawer from './cashDrawer.model.js';
import ProductionSale from './productionSale.model.js';
import User from './user.model.js';

const CashDrawerTransaction = sequelize.define('cash_drawer_transactions', {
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
    transactionType: { type: DataTypes.STRING(32), allowNull: false, field: 'transaction_type' },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    reference: { type: DataTypes.STRING(120), allowNull: true },
    relatedSaleId: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'related_sale_id',
        references: { model: ProductionSale, key: 'id' },
        onDelete: 'RESTRICT',
    },
    description: { type: DataTypes.STRING(500), allowNull: true },
    createdByUserId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'created_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'cash_drawer_transactions',
    indexes: [{ name: 'cash_drawer_transactions_session_created_idx', fields: ['cash_drawer_id', 'createdAt'] }],
});

export default CashDrawerTransaction;