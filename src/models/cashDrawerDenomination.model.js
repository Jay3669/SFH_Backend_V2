import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import CashDrawer from './cashDrawer.model.js';

const CashDrawerDenomination = sequelize.define('cash_drawer_denominations', {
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
    stage: { type: DataTypes.STRING(16), allowNull: false },
    denomination: { type: DataTypes.DECIMAL(8, 2), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'cash_drawer_denominations',
    indexes: [{
        name: 'cash_drawer_denominations_session_stage_unique',
        unique: true,
        fields: ['cash_drawer_id', 'stage', 'denomination'],
    }],
});

export default CashDrawerDenomination;