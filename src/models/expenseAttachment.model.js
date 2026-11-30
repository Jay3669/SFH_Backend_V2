import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import OperatingExpense from './operatingExpense.model.js';
import User from './user.model.js';

const ExpenseAttachment = sequelize.define('expense_attachments', {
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
    fileName: { type: DataTypes.STRING(255), allowNull: false, field: 'file_name' },
    mimeType: { type: DataTypes.STRING(100), allowNull: false, field: 'mime_type' },
    fileSize: { type: DataTypes.INTEGER, allowNull: false, field: 'file_size' },
    fileData: { type: DataTypes.BLOB, allowNull: false, field: 'file_data' },
    uploadedBy: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'uploaded_by',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'expense_attachments',
});

export default ExpenseAttachment;
