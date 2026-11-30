import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import OperatingExpense from './operatingExpense.model.js';
import User from './user.model.js';

const ExpensePayment = sequelize.define('expense_payments', {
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
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    paymentMethod: { type: DataTypes.STRING(24), allowNull: false, field: 'payment_method' },
    referenceNumber: { type: DataTypes.STRING(100), allowNull: true, field: 'reference_number' },
    paidAt: { type: DataTypes.DATE, allowNull: false, field: 'paid_at' },
    recordedBy: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'recorded_by',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'completed' },
    reversedAt: { type: DataTypes.DATE, allowNull: true, field: 'reversed_at' },
    reversedBy: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'reversed_by',
        references: { model: User, key: 'id' },
        onDelete: 'SET NULL',
    },
    reversalReason: { type: DataTypes.STRING(1000), allowNull: true, field: 'reversal_reason' },
    requestKey: { type: DataTypes.UUID, allowNull: true, field: 'request_key' },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'expense_payments',
});

export default ExpensePayment;
