import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';

const MenuItemGroup = sequelize.define('menu_item_groups', {
    id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
    },
    name: {
        type: DataTypes.STRING(120),
        allowNull: false,
    },
    categoryId: {
        type: DataTypes.UUID,
        allowNull: false,
    },
    category: {
        type: DataTypes.STRING(80),
        allowNull: false,
    },
    displayOrder: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'display_order',
    },
    isVegetarian: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    description: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    imageUrl: {
        type: DataTypes.STRING(2048),
        allowNull: true,
    },
}, {
    schema,
    timestamps: true,
    freezeTableName: true,
    tableName: 'menu_item_groups',
});

export default MenuItemGroup;
