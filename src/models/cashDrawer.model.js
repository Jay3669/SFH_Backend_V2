import { DataTypes } from "sequelize";
import { schema, sequelize } from "../config/db.js";
import User from "./user.model.js";

const CashDrawer = sequelize.define("cash_drawers", {
    id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    business_date: {
        type: DataTypes.DATEONLY,
        allowNull: false
    },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
    },
    cashier_id: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: User, key: "id" },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
    },
    issuedByUserId: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'issued_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    receivedByUserId: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'received_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    opening_balance: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false
    },
    openingConfirmedAt: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'opening_confirmed_at',
    },
    actual_cash: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: true
    },
    expected_cash: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: true
    },
    variance: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: true
    },
    cash_taken: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
    },
    closingSubmittedByUserId: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'closing_submitted_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    verifiedByUserId: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'verified_by_user_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    verifiedAt: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'verified_at',
    },
    closingNotes: {
        type: DataTypes.STRING(1000),
        allowNull: true,
        field: 'closing_notes',
    },
    status: {
        type: DataTypes.STRING(24),
        allowNull: false,
        defaultValue: "open"
    },
    opened_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW
    },
    closed_at: {
        type: DataTypes.DATE,
        allowNull: true
    },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    indexes: [
        { fields: ["cashier_id", "business_date"] },
        { fields: ["status", "opened_at"] },
        { name: 'cash_drawers_branch_business_date_unique', unique: true, fields: ['branch_id', 'business_date'] },
    ],
});

export default CashDrawer;
