import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import User from './user.model.js';
import { Role } from './auth.model.js';

const options = (tableName) => ({
    schema,
    tableName,
    freezeTableName: true,
    timestamps: true,
});

export const StaffRoleAssignment = sequelize.define('StaffRoleAssignment', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    staffId: { type: DataTypes.UUID, allowNull: false },
    roleId: { type: DataTypes.STRING(30), allowNull: false },
    effectiveFrom: { type: DataTypes.DATEONLY, allowNull: false },
    effectiveTo: { type: DataTypes.DATEONLY, allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'active' },
    createdBy: { type: DataTypes.UUID, allowNull: true },
    updatedBy: { type: DataTypes.UUID, allowNull: true },
}, options('staff_role_assignments'));

export const StaffActivityLog = sequelize.define('StaffActivityLog', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    staffId: { type: DataTypes.UUID, allowNull: false },
    action: { type: DataTypes.STRING(80), allowNull: false },
    actorId: { type: DataTypes.UUID, allowNull: true },
    details: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
}, options('staff_activity_logs'));

export function initializeStaffRoleAssociations() {
    StaffRoleAssignment.belongsTo(User, { foreignKey: 'staffId', as: 'staff' });
    StaffRoleAssignment.belongsTo(Role, { foreignKey: 'roleId', as: 'role' });
}
