import { Op, UniqueConstraintError } from 'sequelize';
import { randomUUID } from 'node:crypto';
import database, { schema } from '../config/database.js';
import { StockCategory, StockItem, StockItemCatalog, StockMovement } from '../models/stock.model.js';
import Branch from '../models/branch.model.js';
import {
    getBranchId,
    runWithBranchContext,
    runWithoutBranchContext,
} from '../utils/branchContext.js';
import {
    MAX_STOCK_QUANTITY,
    validateStockItemInput,
    validateStockMovementInput,
    validateStockTransferInput,
} from '../validators/stockValidator.js';
import { calculateWeightedAverageCost } from '../utils/stockCost.js';

export class StockError extends Error {
    constructor(statusCode, message, code = 'STOCK_ERROR') {
        super(message);
        this.name = 'StockError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const throwValidationError = (result) => {
    if (result.error) throw new StockError(400, result.error, 'VALIDATION_ERROR');
    return result.value;
};

const parsePagination = (query) => {
    const page = query.page === undefined ? 1 : Number(query.page);
    const limit = query.limit === undefined ? 20 : Number(query.limit);
    if (!Number.isInteger(page) || page < 1 ||
        !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new StockError(400, 'Page must be positive and limit must be from 1 to 100.', 'VALIDATION_ERROR');
    }
    return { page, limit, offset: (page - 1) * limit };
};

const isNotFound = () => new StockError(404, 'Stock item not found.', 'NOT_FOUND');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKU_PATTERN = /^(.*?)(\d+)$/;

const parseSkuPattern = (sku) => {
    if (typeof sku !== 'string') return null;
    const normalized = sku.trim();
    const match = normalized.match(SKU_PATTERN);
    if (!match) return null;
    const prefix = match[1];
    const digits = match[2];
    return {
        prefix,
        suffix: '',
        width: digits.length,
        number: Number(digits),
    };
};

const formatCategorySku = (category) => {
    const number = Number(category.skuNextNumber);
    const width = Number(category.skuWidth);
    return `${category.skuPrefix || ''}${String(number).padStart(width, '0')}${category.skuSuffix || ''}`;
};

const inferCategorySkuSequence = async (categoryId, transaction) => {
    const catalogItems = await StockItemCatalog.findAll({
        attributes: ['sku'],
        where: {
            categoryId,
            sku: { [Op.ne]: null },
        },
        raw: true,
        transaction,
    });
    const patterns = new Map();
    for (const item of catalogItems) {
        const parsed = parseSkuPattern(item.sku);
        if (!parsed) continue;
        const key = `${parsed.prefix}\u001f${parsed.suffix}`;
        const current = patterns.get(key) || {
            prefix: parsed.prefix,
            suffix: parsed.suffix,
            width: parsed.width,
            maxNumber: parsed.number,
        };
        current.width = Math.max(current.width, parsed.width);
        current.maxNumber = Math.max(current.maxNumber, parsed.number);
        patterns.set(key, current);
    }
    if (patterns.size === 0) return null;
    return [...patterns.values()].sort((a, b) => b.maxNumber - a.maxNumber)[0];
};

const ensureCategorySkuSequence = async (category, transaction) => {
    if (category.skuAutoEnabled &&
        category.skuPrefix !== null &&
        category.skuNextNumber !== null &&
        category.skuWidth !== null) {
        return;
    }
    const inferred = await inferCategorySkuSequence(category.id, transaction);
    if (!inferred) return;
    const sequenceValues = {
        skuPrefix: inferred.prefix,
        skuSuffix: inferred.suffix,
        skuNextNumber: inferred.maxNumber + 1,
        skuWidth: inferred.width,
        skuAutoEnabled: true,
    };
    if (typeof category.update === 'function') {
        await category.update(sequenceValues, { transaction });
    } else {
        Object.assign(category, sequenceValues);
    }
};

const findAvailableCategorySku = async (category, transaction) => {
    for (let attempt = 0; attempt < 10000; attempt += 1) {
        const sku = formatCategorySku(category);
        const existing = await StockItemCatalog.findOne({
            attributes: ['id'],
            where: { sku },
            transaction,
        });
        if (!existing) {
            const nextNumber = Number(category.skuNextNumber) + 1;
            if (typeof category.update === 'function') {
                await category.update({ skuNextNumber: nextNumber }, { transaction });
            } else {
                category.skuNextNumber = nextNumber;
            }
            return sku;
        }
        const nextNumber = Number(category.skuNextNumber) + 1;
        if (typeof category.update === 'function') {
            await category.update({ skuNextNumber: nextNumber }, { transaction });
        } else {
            category.skuNextNumber = nextNumber;
        }
    }
    throw new StockError(409, 'No available SKU remains for this category.', 'CONFLICT');
};

export const getNextStockSku = async (categoryId) => {
    if (typeof categoryId !== 'string' || !UUID_PATTERN.test(categoryId)) {
        throw new StockError(400, 'A valid stock category ID is required.', 'VALIDATION_ERROR');
    }
    return runWithoutBranchContext(() => database.sequelize.transaction(async (transaction) => {
        const category = await StockCategory.findByPk(categoryId, {
            transaction,
            lock: transaction.LOCK?.UPDATE,
        });
        if (!category) throw new StockError(404, 'Stock category not found.', 'NOT_FOUND');
        await ensureCategorySkuSequence(category, transaction);
        if (category.skuAutoEnabled) {
            const preview = formatCategorySku(category);
            return { mode: 'generated', sku: preview, readOnly: true };
        }
        return { mode: 'manual', sku: null, readOnly: false };
    }));
};
const validateItemId = (id) => {
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
        throw new StockError(400, 'A valid stock item ID is required.', 'VALIDATION_ERROR');
    }
};
const uniqueStockItemError = (error) => {
    if (error instanceof UniqueConstraintError) {
        const fields = Array.isArray(error.fields) ? error.fields : Object.keys(error.fields || {});
        const constraint = error.original?.constraint || error.parent?.constraint || '';
        if (fields.includes('sku') || constraint.includes('sku')) {
            throw new StockError(409, 'A stock item with this SKU already exists.', 'CONFLICT');
        }
        if (fields.some((field) => ['itemCode', 'item_code'].includes(field)) || constraint.includes('item_code')) {
            throw new StockError(409, 'A stock item with this item code already exists.', 'CONFLICT');
        }
        throw new StockError(409, 'A stock item with a duplicate SKU or item code already exists.', 'CONFLICT');
    }
    throw error;
};

const resolveCategory = async (value, transaction) => {
    let category;
    if (value.categoryId) {
        category = await StockCategory.findByPk(value.categoryId, { transaction });
    } else if (value.category) {
        category = await StockCategory.findOne({
            where: database.sequelize.where(
                database.sequelize.fn('lower', database.sequelize.col('name')),
                value.category.toLowerCase(),
            ),
            transaction,
        });
    }
    if (!category) throw new StockError(400, 'Select an existing stock category.', 'VALIDATION_ERROR');
    return { categoryId: category.id, category: category.name };
};

const itemWhere = (query) => {
    const where = {};
    if (query.status === 'inactive') {
        where.isActive = false;
    } else if (query.status !== 'all') {
        where.isActive = true;
    }
    if (typeof query.category === 'string' && query.category.trim()) {
        where.category = query.category.trim();
    }
    if (typeof query.categoryId === 'string' && query.categoryId.trim()) {
        if (!UUID_PATTERN.test(query.categoryId)) {
            throw new StockError(400, 'A valid stock category ID is required.', 'VALIDATION_ERROR');
        }
        where.categoryId = query.categoryId;
    }
    if (typeof query.q === 'string' && query.q.trim()) {
        const pattern = `%${query.q.trim().slice(0, 100)}%`;
        where[Op.or] = [
            { name: { [Op.iLike]: pattern } },
            { itemCode: { [Op.iLike]: pattern } },
            { sku: { [Op.iLike]: pattern } },
            { category: { [Op.iLike]: pattern } },
        ];
    }
    if (query.status === 'low') {
        where.isActive = true;
        where.quantity = { [Op.gt]: 0, [Op.lte]: database.sequelize.col('reorderLevel') };
    } else if (query.status === 'out') {
        where.isActive = true;
        where.quantity = { [Op.lte]: 0 };
    }
    return where;
};

export const listStockItems = async (query) => {
    if (query.status !== undefined && !['active', 'all', 'inactive', 'low', 'out'].includes(query.status)) {
        throw new StockError(400, 'Status must be active, inactive, low, out, or all.', 'VALIDATION_ERROR');
    }
    const { page, limit, offset } = parsePagination(query);
    const { count, rows } = await StockItem.findAndCountAll({
        where: itemWhere(query),
        limit,
        offset,
        order: [['displayOrder', 'ASC'], ['name', 'ASC']],
    });
    return {
        items: rows,
        pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) },
    };
};

export const getStockSummary = async () => {
    const now = new Date();
    const dateParts = new Intl.DateTimeFormat('en-US', {
        timeZone: process.env.STOCK_TIME_ZONE || 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(now);
    const getPart = (type) => Number(dateParts.find((part) => part.type === type)?.value);
    const midnightUtc = Date.UTC(getPart('year'), getPart('month') - 1, getPart('day'));
    const atMidnightGuess = new Intl.DateTimeFormat('en-US', {
        timeZone: process.env.STOCK_TIME_ZONE || 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(new Date(midnightUtc));
    const localAtGuess = Date.UTC(
        Number(atMidnightGuess.find((part) => part.type === 'year')?.value),
        Number(atMidnightGuess.find((part) => part.type === 'month')?.value) - 1,
        Number(atMidnightGuess.find((part) => part.type === 'day')?.value),
        Number(atMidnightGuess.find((part) => part.type === 'hour')?.value),
        Number(atMidnightGuess.find((part) => part.type === 'minute')?.value),
        Number(atMidnightGuess.find((part) => part.type === 'second')?.value),
    );
    const todayStart = new Date(midnightUtc - (localAtGuess - midnightUtc));
    const items = await StockItem.findAll({
        attributes: ['quantity', 'reorderLevel', 'unitCost', 'isActive'],
    });
    const summary = items.reduce((total, item) => {
        total.totalItems += 1;
        if (!item.isActive) return total;
        const quantity = Number(item.quantity);
        const reorderLevel = Number(item.reorderLevel);
        if (quantity <= 0) total.outOfStock += 1;
        else if (reorderLevel > 0 && quantity <= reorderLevel) total.lowStock += 1;
        total.stockValue += quantity * Number(item.unitCost);
        return total;
    }, { totalItems: 0, lowStock: 0, outOfStock: 0, stockValue: 0 });
    const [recentMovements, todayIssues] = await Promise.all([
        StockMovement.findAll({
            limit: 6,
            order: [['createdAt', 'DESC']],
            include: [{ model: StockItem, as: 'item', attributes: ['id', 'name', 'unit'] }],
        }),
        StockMovement.findAll({
            where: {
                type: 'out',
                createdAt: { [Op.gte]: todayStart },
                [Op.or]: [
                    { referenceType: null },
                    { referenceType: { [Op.ne]: 'branch_transfer' } },
                ],
            },
            attributes: ['stockItemId', 'quantity'],
            include: [{ model: StockItem, as: 'item', attributes: ['id', 'name', 'unit'] }],
        }),
    ]);
    const usageByItem = new Map();
    for (const movement of todayIssues) {
        const current = usageByItem.get(movement.stockItemId) || {
            itemId: movement.stockItemId,
            name: movement.item.name,
            unit: movement.item.unit,
            quantity: 0,
        };
        current.quantity += Number(movement.quantity);
        usageByItem.set(movement.stockItemId, current);
    }
    const dailyUsage = [...usageByItem.values()]
        .map((usage) => ({ ...usage, quantity: Math.round(usage.quantity * 1000) / 1000 }))
        .sort((left, right) => left.name.localeCompare(right.name));
    return {
        ...summary,
        stockValue: Math.round(summary.stockValue * 100) / 100,
        dailyUsedItems: dailyUsage.length,
        dailyUsage,
        recentMovements,
    };
};

export const getStockItem = async (id) => {
    validateItemId(id);
    const item = await StockItem.findByPk(id);
    if (!item) throw isNotFound();
    return item;
};

export const createStockItem = async (body) => {
    const value = throwValidationError(validateStockItemInput(body));
    const branchId = getBranchId();
    if (!branchId) {
        throw new StockError(409, 'Select a branch before creating a stock item.', 'BRANCH_REQUIRED');
    }
    try {
        return await database.sequelize.transaction(async (transaction) => {
            await database.sequelize.query(
                `LOCK TABLE "${schema}"."stock_item_catalogs" IN SHARE ROW EXCLUSIVE MODE`,
                { transaction },
            );
            const category = await resolveCategory(value, transaction);
            const lockedCategory = await StockCategory.findByPk(category.categoryId, {
                transaction,
                lock: transaction.LOCK?.UPDATE,
            });
            if (!lockedCategory) {
                throw new StockError(400, 'Select an existing stock category.', 'VALIDATION_ERROR');
            }
            await ensureCategorySkuSequence(lockedCategory, transaction);
            if (lockedCategory.skuAutoEnabled) {
                value.sku = await findAvailableCategorySku(lockedCategory, transaction);
            } else {
                if (!value.sku) {
                    throw new StockError(400, 'Enter the initial SKU for this new category.', 'VALIDATION_ERROR');
                }
                const initialPattern = parseSkuPattern(value.sku);
                if (!initialPattern) {
                    throw new StockError(400, 'The initial SKU must end with a numeric sequence.', 'VALIDATION_ERROR');
                }
                const sequenceValues = {
                    skuPrefix: initialPattern.prefix,
                    skuSuffix: initialPattern.suffix,
                    skuNextNumber: initialPattern.number + 1,
                    skuWidth: initialPattern.width,
                    skuAutoEnabled: true,
                };
                if (typeof lockedCategory.update === 'function') {
                    await lockedCategory.update(sequenceValues, { transaction });
                } else {
                    Object.assign(lockedCategory, sequenceValues);
                }
            }
            const catalogItem = await StockItemCatalog.create({
                name: value.name,
                sku: value.sku,
                categoryId: category.categoryId,
                category: category.category,
                unit: value.unit,
                imageUrl: value.imageUrl,
                displayOrder: value.displayOrder,
            }, { transaction });
            const branches = await Branch.findAll({
                attributes: ['id'],
                raw: true,
                transaction,
            });
            const branchItems = branches.map((branch) => ({
                catalogId: catalogItem.id,
                branchId: branch.id,
                itemCode: catalogItem.itemCode,
                name: catalogItem.name,
                sku: catalogItem.sku,
                categoryId: catalogItem.categoryId,
                category: catalogItem.category,
                unit: catalogItem.unit,
                imageUrl: catalogItem.imageUrl,
                displayOrder: catalogItem.displayOrder,
                quantity: 0,
                reorderLevel: branch.id.toLowerCase() === branchId.toLowerCase() ? value.reorderLevel : 0,
                unitCost: 0,
                expiryDate: branch.id.toLowerCase() === branchId.toLowerCase() ? value.expiryDate : null,
                isActive: true,
            }));
            const items = await runWithoutBranchContext(() => StockItem.bulkCreate(
                branchItems,
                { transaction, returning: true },
            ));
            const branchItem = items.find(
                (item) => item.branchId.toLowerCase() === branchId.toLowerCase(),
            );
            if (!branchItem) {
                throw new StockError(409, 'The selected branch is unavailable.', 'BRANCH_REQUIRED');
            }
            return branchItem;
        });
    } catch (error) {
        uniqueStockItemError(error);
    }
};

export const updateStockItem = async (id, body) => {
    validateItemId(id);
    const value = throwValidationError(validateStockItemInput(body, true));
    try {
        return await database.sequelize.transaction(async (transaction) => {
            const item = await StockItem.findByPk(id, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!item) throw isNotFound();

            const sharedValues = {};
            for (const field of ['name', 'sku', 'unit', 'imageUrl', 'displayOrder']) {
                if (Object.prototype.hasOwnProperty.call(value, field)) {
                    sharedValues[field] = value[field];
                }
            }
            if (value.categoryId || value.category) {
                Object.assign(sharedValues, await resolveCategory(value, transaction));
            }
            if (Object.keys(sharedValues).length > 0) {
                const catalogItem = await StockItemCatalog.findByPk(item.catalogId, {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                });
                if (!catalogItem) {
                    throw new StockError(500, 'The stock item catalog entry is missing.', 'CATALOG_ITEM_MISSING');
                }
                await catalogItem.update(sharedValues, { transaction });
                await runWithoutBranchContext(() => StockItem.update(
                    sharedValues,
                    { where: { catalogId: catalogItem.id }, transaction },
                ));
            }

            const localValues = {};
            for (const field of ['reorderLevel', 'expiryDate']) {
                if (Object.prototype.hasOwnProperty.call(value, field)) {
                    localValues[field] = value[field];
                }
            }
            if (Object.keys(localValues).length > 0) {
                await item.update(localValues, { transaction });
            }
            return item.reload({ transaction });
        });
    } catch (error) {
        uniqueStockItemError(error);
    }
};

export const initializeBranchStockItems = async (branchId, transaction) => runWithoutBranchContext(async () => {
    const catalogItems = await StockItemCatalog.findAll({
        attributes: [
            'id', 'itemCode', 'name', 'sku', 'categoryId', 'category',
            'unit', 'imageUrl', 'displayOrder',
        ],
        raw: true,
        transaction,
    });
    if (catalogItems.length === 0) return [];

    return StockItem.bulkCreate(catalogItems.map((catalogItem) => ({
        catalogId: catalogItem.id,
        branchId,
        itemCode: catalogItem.itemCode,
        name: catalogItem.name,
        sku: catalogItem.sku,
        categoryId: catalogItem.categoryId,
        category: catalogItem.category,
        unit: catalogItem.unit,
        imageUrl: catalogItem.imageUrl,
        displayOrder: catalogItem.displayOrder,
        quantity: 0,
        reorderLevel: 0,
        unitCost: 0,
        expiryDate: null,
        isActive: true,
    })), { transaction, returning: true });
});

export const archiveStockItem = async (id) => {
    validateItemId(id);
    const item = await StockItem.findByPk(id);
    if (!item) throw isNotFound();
    await item.update({ isActive: false });
    return item;
};

export const restoreStockItem = async (id) => {
    validateItemId(id);
    const item = await StockItem.findByPk(id);
    if (!item) throw isNotFound();
    await item.update({ isActive: true });
    return item;
};

export const createStockMovement = async ({ itemId, body, actorUserId }) => {
    validateItemId(itemId);
    const value = throwValidationError(validateStockMovementInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const item = await StockItem.findByPk(itemId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!item || !item.isActive) throw isNotFound();

        const beforeUnits = Math.round(Number(item.quantity) * 1000);
        const inputUnits = Math.round(value.quantity * 1000);
        const afterUnits = value.type === 'in'
            ? beforeUnits + inputUnits
            : value.type === 'out'
                ? beforeUnits - inputUnits
                : inputUnits;
        if (afterUnits < 0) {
            throw new StockError(400, 'The requested stock issue exceeds the available quantity.', 'INSUFFICIENT_STOCK');
        }
        if (afterUnits > Math.round(MAX_STOCK_QUANTITY * 1000)) {
            throw new StockError(400, 'The resulting stock quantity is too large.', 'VALIDATION_ERROR');
        }

        const beforeQuantity = beforeUnits / 1000;
        const afterQuantity = afterUnits / 1000;
        const changes = { quantity: afterQuantity };
        if (value.type === 'in') {
            changes.unitCost = calculateWeightedAverageCost(
                beforeQuantity,
                Number(item.unitCost),
                value.quantity,
                value.unitCost,
            );
        }
        await item.update(changes, { transaction });
        const movement = await StockMovement.create({
            stockItemId: item.id,
            type: value.type,
            quantity: value.quantity,
            unitCost: value.type === 'in' ? value.unitCost : null,
            totalCost: value.type === 'in' ? value.totalCost : null,
            change: (afterUnits - beforeUnits) / 1000,
            beforeQuantity,
            afterQuantity,
            unit: item.unit,
            reason: value.reason,
            actorUserId,
        }, { transaction });
        return { item, movement };
    });
};

export const listStockMovements = async (query) => {
    const { page, limit, offset } = parsePagination(query);
    const where = {};
    if (typeof query.itemId === 'string' && query.itemId) {
        validateItemId(query.itemId);
        where.stockItemId = query.itemId;
    }
    if (typeof query.type === 'string' && query.type) {
        if (!['in', 'out', 'count'].includes(query.type)) {
            throw new StockError(400, 'Movement type must be in, out, or count.', 'VALIDATION_ERROR');
        }
        where.type = query.type;
    }
    const { count, rows } = await StockMovement.findAndCountAll({
        where,
        limit,
        offset,
        order: [['createdAt', 'DESC']],
        include: [{ model: StockItem, as: 'item', attributes: ['id', 'name', 'sku', 'unit'] }],
    });
    return {
        movements: rows,
        pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) },
    };
};

export const listStockTransferDestinationItems = async (destinationBranchId, query = {}) => {
    if (typeof destinationBranchId !== 'string' || !UUID_PATTERN.test(destinationBranchId)) {
        throw new StockError(400, 'A valid destination branch ID is required.', 'VALIDATION_ERROR');
    }
    const normalizedDestinationBranchId = destinationBranchId.toLowerCase();
    const sourceBranchId = getBranchId();
    if (!sourceBranchId) {
        throw new StockError(409, 'Select a source branch before viewing transfer items.', 'BRANCH_REQUIRED');
    }
    if (normalizedDestinationBranchId === sourceBranchId) {
        throw new StockError(400, 'Choose a different destination branch.', 'VALIDATION_ERROR');
    }

    const destinationBranch = await Branch.findByPk(normalizedDestinationBranchId);
    if (!destinationBranch) throw new StockError(404, 'Destination branch not found.', 'NOT_FOUND');

    return runWithBranchContext(normalizedDestinationBranchId, async () => {
        const result = await listStockItems({
            q: query.q,
            status: 'active',
            page: 1,
            limit: 100,
        });
        return { branch: destinationBranch, ...result };
    });
};

export const transferStockItem = async ({ itemId, body, actorUserId }) => {
    validateItemId(itemId);
    const value = throwValidationError(validateStockTransferInput(body));
    const sourceBranchId = getBranchId();
    if (!sourceBranchId) {
        throw new StockError(409, 'Select a source branch before transferring stock.', 'BRANCH_REQUIRED');
    }
    if (value.destinationBranchId === sourceBranchId) {
        throw new StockError(400, 'Choose a different destination branch.', 'VALIDATION_ERROR');
    }

    const [sourceBranch, destinationBranch] = await Promise.all([
        Branch.findByPk(sourceBranchId),
        Branch.findByPk(value.destinationBranchId),
    ]);
    if (!sourceBranch) throw new StockError(404, 'Source branch not found.', 'NOT_FOUND');
    if (!destinationBranch) throw new StockError(404, 'Destination branch not found.', 'NOT_FOUND');

    return database.sequelize.transaction(async (transaction) => {
        const findSourceItem = () => StockItem.findByPk(itemId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        const findDestinationItem = () => runWithBranchContext(
            value.destinationBranchId,
            () => StockItem.findByPk(value.destinationStockItemId, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            }),
        );

        let sourceItem;
        let destinationItem;
        if (sourceBranchId.localeCompare(value.destinationBranchId) < 0) {
            sourceItem = await findSourceItem();
            destinationItem = await findDestinationItem();
        } else {
            destinationItem = await findDestinationItem();
            sourceItem = await findSourceItem();
        }

        if (!sourceItem || !sourceItem.isActive) throw isNotFound();
        if (!destinationItem || !destinationItem.isActive) {
            throw new StockError(404, 'Active destination stock item not found.', 'NOT_FOUND');
        }
        if (sourceItem.unit.trim().toLowerCase() !== destinationItem.unit.trim().toLowerCase()) {
            throw new StockError(400, 'Source and destination stock items must use the same unit.', 'UNIT_MISMATCH');
        }

        const quantityUnits = Math.round(value.quantity * 1000);
        const sourceBeforeUnits = Math.round(Number(sourceItem.quantity) * 1000);
        const destinationBeforeUnits = Math.round(Number(destinationItem.quantity) * 1000);
        if (quantityUnits > sourceBeforeUnits) {
            throw new StockError(400, 'The requested transfer exceeds the available source quantity.', 'INSUFFICIENT_STOCK');
        }
        const sourceAfterUnits = sourceBeforeUnits - quantityUnits;
        const destinationAfterUnits = destinationBeforeUnits + quantityUnits;
        if (destinationAfterUnits > Math.round(MAX_STOCK_QUANTITY * 1000)) {
            throw new StockError(400, 'The resulting destination stock quantity is too large.', 'VALIDATION_ERROR');
        }

        const quantity = quantityUnits / 1000;
        const sourceBeforeQuantity = sourceBeforeUnits / 1000;
        const sourceAfterQuantity = sourceAfterUnits / 1000;
        const destinationBeforeQuantity = destinationBeforeUnits / 1000;
        const destinationAfterQuantity = destinationAfterUnits / 1000;
        const unitCost = Number(sourceItem.unitCost);
        const transferId = randomUUID();

        await sourceItem.update({ quantity: sourceAfterQuantity }, { transaction });
        await runWithBranchContext(value.destinationBranchId, () => destinationItem.update({
            quantity: destinationAfterQuantity,
            unitCost: calculateWeightedAverageCost(
                destinationBeforeQuantity,
                Number(destinationItem.unitCost),
                quantity,
                unitCost,
            ),
        }, { transaction }));

        const sourceMovement = await StockMovement.create({
            stockItemId: sourceItem.id,
            type: 'out',
            quantity,
            unitCost,
            totalCost: null,
            change: -quantity,
            beforeQuantity: sourceBeforeQuantity,
            afterQuantity: sourceAfterQuantity,
            unit: sourceItem.unit,
            reason: `Branch transfer to ${destinationBranch.name}`,
            referenceType: 'branch_transfer',
            referenceId: transferId,
            actorUserId,
        }, { transaction });

        const destinationMovement = await runWithBranchContext(value.destinationBranchId, () => (
            StockMovement.create({
                stockItemId: destinationItem.id,
                type: 'in',
                quantity,
                unitCost,
                totalCost: null,
                change: quantity,
                beforeQuantity: destinationBeforeQuantity,
                afterQuantity: destinationAfterQuantity,
                unit: destinationItem.unit,
                reason: `Branch transfer from ${sourceBranch.name}`,
                referenceType: 'branch_transfer',
                referenceId: transferId,
                actorUserId,
            }, { transaction })
        ));

        return {
            transferId,
            sourceItem,
            destinationItem,
            sourceMovement,
            destinationMovement,
        };
    });
};

