import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import OperatingExpense from './operatingExpense.model.js';
import User from './user.model.js';

const ExpenseAuditLog = sequelize.define('expense_audit_logs', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    expenseId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'expense_id',
        references: { model: OperatingExpense, key: 'id' },
        onDelete: 'RESTRICT',
    },
    actorId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'actor_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    action: { type: DataTypes.STRING(48), allowNull: false },
    changes: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'expense_audit_logs',
});

export default ExpenseAuditLog;
