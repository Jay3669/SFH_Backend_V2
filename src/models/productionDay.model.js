import { DataTypes } from "sequelize";
import { schema, sequelize } from "../config/db.js";
import User from "./user.model.js";

export const ProductionDay = sequelize.define(
    "production_days",
    {
        productionDate: {
            type: DataTypes.DATEONLY,
            allowNull: false,
            primaryKey: true,
        },
        isClosed: {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        },
        status: {
            type: DataTypes.STRING(24),
            allowNull: false,
            defaultValue: "open",
        },
        closedAt: {
            type: DataTypes.DATE,
            allowNull: true
        },
        closedBy: {
            type: DataTypes.UUID,
            allowNull: true,
            references: { model: User, key: "id" },
            onDelete: "RESTRICT",
        },
        submittedAt: { type: DataTypes.DATE, allowNull: true, field: "submitted_at" },
        submittedBy: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "submitted_by",
            references: { model: User, key: "id" },
            onDelete: "RESTRICT",
        },
        approvedAt: { type: DataTypes.DATE, allowNull: true, field: "approved_at" },
        approvedBy: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "approved_by",
            references: { model: User, key: "id" },
            onDelete: "RESTRICT",
        },
        rejectionReason: { type: DataTypes.STRING(1000), allowNull: true, field: "rejection_reason" },
        closingRemarks: { type: DataTypes.STRING(2000), allowNull: true, field: "closing_remarks" },
        reopenedAt: { type: DataTypes.DATE, allowNull: true, field: "reopened_at" },
        reopenedBy: {
            type: DataTypes.UUID,
            allowNull: true,
            field: "reopened_by",
            references: { model: User, key: "id" },
            onDelete: "RESTRICT",
        },
        reopenReason: { type: DataTypes.STRING(1000), allowNull: true, field: "reopen_reason" },
        totalProducedPlates: {
            type: DataTypes.DECIMAL(14, 3),
            allowNull: false,
            defaultValue: 0,
        },
        totalSoldPlates: {
            type: DataTypes.DECIMAL(14, 3),
            allowNull: false,
            defaultValue: 0,
        },
        totalWastagePlates: {
            type: DataTypes.DECIMAL(14, 3),
            allowNull: false,
            defaultValue: 0,
        },
        totalProductionCost: {
            type: DataTypes.DECIMAL(14, 2),
            allowNull: false,
            defaultValue: 0,
        },
        totalSalesRevenue: {
            type: DataTypes.DECIMAL(14, 2),
            allowNull: false,
            defaultValue: 0,
        },
        totalWastageCost: {
            type: DataTypes.DECIMAL(14, 2),
            allowNull: false,
            defaultValue: 0,
        },
    },
    {
        schema,
        timestamps: true,
        freezeTableName: true,
        tableName: "production_days",
    },
);

export default ProductionDay;