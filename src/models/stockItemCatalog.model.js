import { DataTypes, literal } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import StockCategory from './stockCategory.model.js';

const StockItemCatalog = sequelize.define(
    'StockItemCatalog',
    {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        itemCode: {
            type: DataTypes.STRING(32),
            allowNull: false,
            defaultValue: literal(`'ITM-' || CASE WHEN nextval('${schema}.stock_item_code_seq'::regclass) < 1000000 THEN lpad(currval('${schema}.stock_item_code_seq'::regclass)::text, 6, '0') ELSE currval('${schema}.stock_item_code_seq'::regclass)::text END`),
            field: 'item_code',
        },
        name: {
            type: DataTypes.STRING(120),
            allowNull: false,
        },
        imageUrl: {
            type: DataTypes.STRING(2048),
            allowNull: true,
            field: 'image_url',
        },
        sku: {
            type: DataTypes.STRING(64),
            allowNull: true,
        },
        displayOrder: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 0,
            field: 'display_order',
            validate: { min: 0 },
        },
        categoryId: {
            type: DataTypes.UUID,
            allowNull: false,
            references: { model: StockCategory, key: 'id' },
            onDelete: 'RESTRICT',
        },
        category: {
            type: DataTypes.STRING(80),
            allowNull: false,
        },
        unit: {
            type: DataTypes.STRING(24),
            allowNull: false,
        },
    },
    {
        schema,
        timestamps: true,
        freezeTableName: true,
        tableName: 'stock_item_catalogs',
        indexes: [
            { name: 'stock_item_catalogs_item_code_unique', unique: true, fields: ['item_code'] },
            { name: 'stock_item_catalogs_sku_unique', unique: true, fields: ['sku'] },
        ],
    },
);

export default StockItemCatalog;
