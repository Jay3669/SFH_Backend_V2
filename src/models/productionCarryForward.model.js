import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import MenuItem from './menuItem.model.js';
import ProductionRecord from './productionRecord.model.js';
import ProductionDayClosingEvent from './productionDayClosingEvent.model.js';
import User from './user.model.js';

const ProductionCarryForward = sequelize.define('production_carry_forwards', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    sourceProductionDate: { type: DataTypes.DATEONLY, allowNull: false, field: 'source_production_date' },
    destinationProductionDate: { type: DataTypes.DATEONLY, allowNull: false, field: 'destination_production_date' },
    menuItemId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'menu_item_id',
        references: { model: MenuItem, key: 'id' },
        onDelete: 'RESTRICT',
    },
    productionRecordId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'production_record_id',
        references: { model: ProductionRecord, key: 'id' },
        onDelete: 'RESTRICT',
    },
    closingEventId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'closing_event_id',
        references: { model: ProductionDayClosingEvent, key: 'id' },
        onDelete: 'RESTRICT',
    },
    quantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
    costPerPlate: { type: DataTypes.DECIMAL(14, 2), allowNull: false, field: 'cost_per_plate' },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'approved' },
    requestedBy: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'requested_by',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    approvedBy: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'approved_by',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
}, {
    schema,
    tableName: 'production_carry_forwards',
    freezeTableName: true,
    timestamps: true,
    indexes: [
        {
            name: 'production_carry_forwards_source_menu_unique',
            unique: true,
            fields: ['branch_id', 'source_production_date', 'destination_production_date', 'menu_item_id'],
        },
        { name: 'production_carry_forwards_destination_idx', fields: ['branch_id', 'destination_production_date', 'status'] },
    ],
});

export default ProductionCarryForward;
