import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import User from './user.model.js';

const ProductionDayClosingEvent = sequelize.define('production_day_closing_events', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    productionDate: { type: DataTypes.DATEONLY, allowNull: false, field: 'production_date' },
    action: { type: DataTypes.STRING(24), allowNull: false },
    actorUserId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'actor_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    reason: { type: DataTypes.STRING(1000), allowNull: true },
    snapshot: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
}, {
    schema,
    tableName: 'production_day_closing_events',
    freezeTableName: true,
    timestamps: true,
    indexes: [
        { name: 'production_day_closing_events_branch_date_idx', fields: ['branch_id', 'production_date', 'createdAt'] },
    ],
});

export default ProductionDayClosingEvent;
