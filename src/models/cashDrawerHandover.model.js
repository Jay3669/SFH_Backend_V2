import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import CashDrawer from './cashDrawer.model.js';
import User from './user.model.js';

const CashDrawerHandover = sequelize.define('cash_drawer_handovers', {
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
    handoverType: { type: DataTypes.STRING(24), allowNull: false, field: 'handover_type' },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    senderUserId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'sender_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    receiverUserId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'receiver_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'pending' },
    confirmedAt: { type: DataTypes.DATE, allowNull: true, field: 'confirmed_at' },
    notes: { type: DataTypes.STRING(500), allowNull: true },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'cash_drawer_handovers',
});

export default CashDrawerHandover;