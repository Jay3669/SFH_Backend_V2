import { DataTypes } from "sequelize";
import { schema, sequelize } from "../config/db.js";
import User from "./user.model.js";
import ExpenseCategory from "./expenseCategory.model.js";
import ExpenseVendor from "./expenseVendor.model.js";

const OperatingExpense = sequelize.define(
    "operating_expenses",
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        expenseDate: {
            type: DataTypes.DATEONLY,
            allowNull: false
        },
        expenseNumber: {
            type: DataTypes.STRING(40),
            allowNull: true,
            field: "expense_number",
        },
        expenseName: {
            type: DataTypes.STRING(160),
            allowNull: true,
            field: "expense_name",
        },
        expenseTime: {
            type: DataTypes.TIME,
            allowNull: true,
            field: "expense_time",
        },
        category: {
            type: DataTypes.STRING(60),
            allowNull: false
        },
        categoryId: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "category_id",
            references: { model: ExpenseCategory, key: "id" },
            onDelete: "RESTRICT",
        },
        quantity: {
            type: DataTypes.DECIMAL(14, 3),
            allowNull: true,
        },
        unit: {
            type: DataTypes.STRING(24),
            allowNull: true,
        },
        unitPrice: {
            type: DataTypes.DECIMAL(14, 2),
            allowNull: true,
            field: "unit_price",
        },
        paymentMethod: {
            type: DataTypes.STRING(24),
            allowNull: false,
            defaultValue: "cash",
            field: "payment_method",
        },
        paidTo: {
            type: DataTypes.STRING(160),
            allowNull: true,
            field: "paid_to",
        },
        vendorId: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "vendor_id",
            references: { model: ExpenseVendor, key: "id" },
            onDelete: "SET NULL",
        },
        invoiceNumber: {
            type: DataTypes.STRING(80),
            allowNull: true,
            field: "invoice_number",
        },
        description: {
            type: DataTypes.STRING(1000),
            allowNull: false
        },
        amount: {
            type: DataTypes.DECIMAL(14, 2),
            allowNull: false
        },
        createdBy: {
            type: DataTypes.UUID,
            allowNull: false,
            references: { model: User, key: "id" },
            onDelete: "RESTRICT",
        },
        updatedBy: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "updated_by",
            references: { model: User, key: "id" },
            onDelete: "SET NULL",
        },
        approvalStatus: {
            type: DataTypes.STRING(24),
            allowNull: false,
            defaultValue: "approved",
            field: "approval_status",
        },
        paymentStatus: {
            type: DataTypes.STRING(24),
            allowNull: false,
            defaultValue: "paid",
            field: "payment_status",
        },
        submittedAt: {
            type: DataTypes.DATE,
            allowNull: true,
            field: "submitted_at",
        },
        approvedBy: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "approved_by",
            references: { model: User, key: "id" },
            onDelete: "SET NULL",
        },
        approvedAt: {
            type: DataTypes.DATE,
            allowNull: true,
            field: "approved_at",
        },
        rejectionReason: {
            type: DataTypes.STRING(1000),
            allowNull: true,
            field: "rejection_reason",
        },
        requestKey: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "request_key",
        },
        correctionOfExpenseId: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "correction_of_expense_id",
        },
    },
    {
        schema,
        timestamps: true,
        freezeTableName: true,
        tableName: "operating_expenses",
        indexes: [{ name: "operating_expenses_date_idx", fields: ["expenseDate"] }],
    },
);

export default OperatingExpense;