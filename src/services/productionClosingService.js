import crypto from 'node:crypto';
import { Op } from 'sequelize';
import { sequelize } from '../config/db.js';
import Branch from '../models/branch.model.js';
import MenuItem from '../models/menuItem.model.js';
import { Notification, NotificationRecipient } from '../models/notification.model.js';
import ProductionCarryForward from '../models/productionCarryForward.model.js';
import ProductionDayClosingEvent from '../models/productionDayClosingEvent.model.js';
import ProductionDay from '../models/productionDay.model.js';
import ProductionDayItem from '../models/productionDayItem.model.js';
import ProductionIngredient from '../models/productionIngredient.model.js';
import ProductionRecord from '../models/productionRecord.model.js';
import ProductionSale from '../models/productionSale.model.js';
import ProductionSaleItem from '../models/productionSaleItem.model.js';
import Recipe from '../models/recipes.model.js';
import RecipeVersion from '../models/recipeVersion.model.js';
import User from '../models/user.model.js';
import { getBranchId, runWithBranchContext } from '../utils/branchContext.js';
import { calculateProductionReconciliation } from '../utils/productionClosingMath.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const QUANTITY_TOLERANCE = 0.0005;
const CLOSED_STATUSES = new Set(['submitted', 'closed']);

export class ProductionClosingError extends Error {
    constructor(statusCode, message, code = 'PRODUCTION_CLOSING_ERROR') {
        super(message);
        this.name = 'ProductionClosingError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const badRequest = (message) => new ProductionClosingError(400, message, 'VALIDATION_ERROR');
const notFound = (message) => new ProductionClosingError(404, message, 'NOT_FOUND');
const conflict = (message) => new ProductionClosingError(409, message, 'CONFLICT');
const roundQuantity = (value) => Math.round(value * 1000) / 1000;
const roundMoney = (value) => Math.round(value * 100) / 100;
const num = (value) => Number(value || 0);

const validateDate = (date) => {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw badRequest('productionDate must be a valid YYYY-MM-DD date.');
    }
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
        throw badRequest('productionDate must be a valid YYYY-MM-DD date.');
    }
    return date;
};

const requireBranch = () => {
    const branchId = getBranchId();
    if (!branchId) throw new ProductionClosingError(409, 'Select a branch before managing production closing.');
    return branchId;
};

const requireUuid = (value, label) => {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw badRequest(`${label} must be a valid identifier.`);
};

const parseQuantity = (value, label) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 99999999999.999) {
        throw badRequest(`${label} must be a non-negative number.`);
    }
    if (Math.abs(value * 1000 - Math.round(value * 1000)) > 1e-7) {
        throw badRequest(`${label} cannot have more than three decimal places.`);
    }
    return roundQuantity(value);
};

const requireReason = (reason, label) => {
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000) {
        throw badRequest(`${label} is required and must be 1,000 characters or fewer.`);
    }
    return reason.trim();
};

const nextDate = (date) => {
    const value = new Date(`${date}T00:00:00.000Z`);
    value.setUTCDate(value.getUTCDate() + 1);
    return value.toISOString().slice(0, 10);
};

const lockProductionDay = async (productionDate, transaction) => {
    await ProductionDay.findOrCreate({
        where: { productionDate },
        defaults: { productionDate },
        transaction,
    });
    const day = await ProductionDay.findOne({
        where: { productionDate },
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (!day) throw new ProductionClosingError(503, 'The production day could not be initialized.');
    return day;
};

const saleItemInclude = {
    model: ProductionSale,
    as: 'sale',
    attributes: [],
    where: { paymentStatus: 'completed' },
    required: true,
};

const loadBasis = async (productionDate, transaction) => {
    const records = await ProductionRecord.findAll({
        where: { productionDate, status: 'confirmed' },
        include: [
            {
                model: MenuItem,
                as: 'menuItem',
                attributes: ['id', 'name'],
                required: true,
            },
            {
                model: RecipeVersion,
                as: 'recipeVersion',
                attributes: ['id'],
                include: [{
                    model: Recipe,
                    as: 'recipe',
                    attributes: ['name'],
                }],
            },
        ],
        order: [['createdAt', 'ASC'], ['id', 'ASC']],
        transaction,
        ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
    });
    const recordIds = records.map((record) => record.id);
    const sales = recordIds.length
        ? await ProductionSaleItem.findAll({
            where: { productionRecordId: recordIds },
            attributes: ['productionRecordId', 'menuItemId', 'quantity', 'totalPrice', 'costPerPlate'],
            include: [saleItemInclude],
            transaction,
            ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
        })
        : [];
    const ingredientRecordIds = records.filter((record) => !record.isCarryForward).map((record) => record.id);
    const ingredients = ingredientRecordIds.length
        ? await ProductionIngredient.findAll({
            where: { productionRecordId: ingredientRecordIds },
            attributes: ['productionRecordId', 'stockItemId', 'ingredientName', 'quantityDeducted', 'unit', 'totalCost'],
            transaction,
            ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
        })
        : [];
    const grouped = new Map();
    const recordById = new Map(records.map((record) => [record.id, record]));
    for (const record of records) {
        const row = grouped.get(record.menuItemId) || {
            menuItemId: record.menuItemId,
            name: record.menuItem.name,
            recipeName: record.recipeVersion?.recipe?.name || null,
            openingPlates: 0,
            producedPlates: 0,
            soldPlates: 0,
            totalAvailableCost: 0,
            productionCost: 0,
            salesRevenue: 0,
            costOfSoldFood: 0,
            ingredientConsumption: new Map(),
        };
        const plates = num(record.actualPlateCount ?? record.expectedPlateCount);
        if (record.isCarryForward) {
            row.openingPlates += plates;
        } else {
            row.producedPlates += plates;
            row.productionCost += num(record.totalProductionCost);
        }
        row.totalAvailableCost += num(record.totalProductionCost);
        grouped.set(record.menuItemId, row);
    }
    for (const ingredient of ingredients) {
        const record = recordById.get(ingredient.productionRecordId);
        const row = record && grouped.get(record.menuItemId);
        if (!row) continue;
        const key = `${ingredient.stockItemId}:${ingredient.unit}`;
        const consumption = row.ingredientConsumption.get(key) || {
            stockItemId: ingredient.stockItemId,
            name: ingredient.ingredientName,
            quantity: 0,
            unit: ingredient.unit,
            totalCost: 0,
        };
        consumption.quantity += num(ingredient.quantityDeducted);
        consumption.totalCost += num(ingredient.totalCost);
        row.ingredientConsumption.set(key, consumption);
    }
    for (const sale of sales) {
        const record = recordById.get(sale.productionRecordId);
        if (!record) continue;
        const row = grouped.get(record.menuItemId);
        if (!row) continue;
        const quantity = num(sale.quantity);
        row.soldPlates += quantity;
        row.salesRevenue += num(sale.totalPrice);
        row.costOfSoldFood += quantity * num(sale.costPerPlate);
    }
    return [...grouped.values()].map((row) => ({
        ...row,
        openingPlates: roundQuantity(row.openingPlates),
        producedPlates: roundQuantity(row.producedPlates),
        soldPlates: roundQuantity(row.soldPlates),
        totalAvailableCost: roundMoney(row.totalAvailableCost),
        productionCost: roundMoney(row.productionCost),
        salesRevenue: roundMoney(row.salesRevenue),
        costOfSoldFood: roundMoney(row.costOfSoldFood),
        ingredientConsumption: [...row.ingredientConsumption.values()].map((ingredient) => ({
            ...ingredient,
            quantity: roundQuantity(ingredient.quantity),
            totalCost: roundMoney(ingredient.totalCost),
        })),
    }));
};

const calculateRow = (basis, saved = {}) => {
    const openingPlates = basis.openingPlates;
    const producedPlates = basis.producedPlates;
    const soldPlates = basis.soldPlates;
    const physicalRemainingPlates = num(saved.physicalRemainingPlates ?? saved.remainingPlates);
    const carryForwardPlates = num(saved.carryForwardPlates);
    const wastagePlates = num(saved.wastagePlates);
    const staffConsumptionPlates = num(saved.staffConsumptionPlates);
    const complimentaryPlates = num(saved.complimentaryPlates);
    const otherConsumptionPlates = num(saved.otherConsumptionPlates);
    const reconciliation = calculateProductionReconciliation({
        openingPlates,
        producedPlates,
        soldPlates,
        physicalRemainingPlates,
        carryForwardPlates,
        wastagePlates,
        staffConsumptionPlates,
        complimentaryPlates,
        otherConsumptionPlates,
    });
    const totalAvailable = openingPlates + producedPlates;
    const averageCostPerPlate = totalAvailable > 0 ? basis.totalAvailableCost / totalAvailable : 0;
    const remainingCost = roundMoney(reconciliation.remainingPlates * averageCostPerPlate);
    const wastageCost = roundMoney(wastagePlates * averageCostPerPlate);
    const carriedCost = roundMoney(carryForwardPlates * averageCostPerPlate);
    return {
        menuItemId: basis.menuItemId,
        menuItemName: basis.name,
        recipeName: basis.recipeName,
        openingPlates,
        producedPlates,
        soldPlates,
        availablePlates: roundQuantity(totalAvailable),
        physicalRemainingPlates: roundQuantity(physicalRemainingPlates),
        remainingPlates: reconciliation.remainingPlates,
        carryForwardPlates: roundQuantity(carryForwardPlates),
        wastagePlates: roundQuantity(wastagePlates),
        staffConsumptionPlates: roundQuantity(staffConsumptionPlates),
        complimentaryPlates: roundQuantity(complimentaryPlates),
        otherConsumptionPlates: roundQuantity(otherConsumptionPlates),
        differencePlates: reconciliation.differencePlates,
        unaccountedPlates: reconciliation.unaccountedPlates,
        averageCostPerPlate: roundMoney(averageCostPerPlate),
        discrepancyReason: saved.discrepancyReason || null,
        carryForwardNotes: saved.carryForwardNotes || null,
        productionCost: basis.productionCost,
        salesRevenue: basis.salesRevenue,
        costOfSoldFood: basis.costOfSoldFood,
        ingredientConsumption: basis.ingredientConsumption,
        remainingCost,
        wastageCost,
        carryForwardCost: carriedCost,
    };
};

const getSavedItems = async (productionDate, transaction) => ProductionDayItem.findAll({
    where: { productionDate },
    order: [['menuItemName', 'ASC'], ['menuItemId', 'ASC']],
    transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
});

const buildClosingRows = async (productionDate, transaction) => {
    const [basisRows, savedRows] = await Promise.all([
        loadBasis(productionDate, transaction),
        getSavedItems(productionDate, transaction),
    ]);
    const savedByMenu = new Map(savedRows.map((row) => [row.menuItemId, row]));
    return basisRows.map((basis) => calculateRow(basis, savedByMenu.get(basis.menuItemId)));
};

const snapshotRows = (rows) => rows.map((row) => ({
    menuItemId: row.menuItemId,
    menuItemName: row.menuItemName,
    openingPlates: row.openingPlates,
    producedPlates: row.producedPlates,
    soldPlates: row.soldPlates,
    physicalRemainingPlates: row.physicalRemainingPlates,
    remainingPlates: row.remainingPlates,
    carryForwardPlates: row.carryForwardPlates,
    wastagePlates: row.wastagePlates,
    staffConsumptionPlates: row.staffConsumptionPlates,
    complimentaryPlates: row.complimentaryPlates,
    otherConsumptionPlates: row.otherConsumptionPlates,
    differencePlates: row.differencePlates,
    unaccountedPlates: row.unaccountedPlates,
    productionCost: row.productionCost,
    salesRevenue: row.salesRevenue,
    costOfSoldFood: row.costOfSoldFood,
    ingredientConsumption: row.ingredientConsumption,
    remainingCost: row.remainingCost,
    wastageCost: row.wastageCost,
    carryForwardCost: row.carryForwardCost,
    discrepancyReason: row.discrepancyReason,
    carryForwardNotes: row.carryForwardNotes,
}));

const sendNotification = async ({ title, message, category, targetRole, recipients, createdBy, actionUrl }, transaction) => {
    if (!recipients.length) return;
    const notification = await Notification.create({
        title,
        message,
        category,
        targetRole,
        createdBy,
        actionUrl,
    }, { transaction });
    await NotificationRecipient.bulkCreate(recipients.map((user) => ({
        notificationId: notification.id,
        userId: user.id,
    })), { transaction, ignoreDuplicates: true });
};

const activeUsers = (where, transaction) => User.findAll({
    where: { ...where, isActive: true, status: 'active' },
    attributes: ['id'],
    transaction,
});

export const getProductionClosing = async (query) => {
    const branchId = requireBranch();
    const productionDate = validateDate(query.productionDate || query.date);
    const [day, rows, events, branch] = await Promise.all([
        ProductionDay.findOne({ where: { productionDate } }),
        buildClosingRows(productionDate),
        ProductionDayClosingEvent.findAll({
            where: { productionDate },
            order: [['createdAt', 'ASC']],
        }),
        Branch.findByPk(branchId),
    ]);
    const actorIds = [...new Set([
        day?.submittedBy,
        day?.approvedBy,
        ...events.map((event) => event.actorUserId),
    ].filter(Boolean))];
    const actors = actorIds.length
        ? await User.findAll({ where: { id: actorIds }, attributes: ['id', 'firstName', 'lastName'] })
        : [];
    const actorNames = new Map(actors.map((actor) => [actor.id, `${actor.firstName} ${actor.lastName}`.trim()]));
    const items = rows;
    return {
        branchId,
        branchName: branch?.name || null,
        productionDate,
        status: day?.status || 'open',
        isClosed: Boolean(day?.isClosed),
        submittedAt: day?.submittedAt || null,
        submittedBy: day?.submittedBy || null,
        submittedByName: day?.submittedBy ? actorNames.get(day.submittedBy) || null : null,
        approvedAt: day?.approvedAt || null,
        approvedBy: day?.approvedBy || null,
        approvedByName: day?.approvedBy ? actorNames.get(day.approvedBy) || null : null,
        rejectionReason: day?.rejectionReason || null,
        closingRemarks: day?.closingRemarks || '',
        items,
        summary: {
            openingPlates: roundQuantity(items.reduce((sum, row) => sum + row.openingPlates, 0)),
            producedPlates: roundQuantity(items.reduce((sum, row) => sum + row.producedPlates, 0)),
            soldPlates: roundQuantity(items.reduce((sum, row) => sum + row.soldPlates, 0)),
            remainingPlates: roundQuantity(items.reduce((sum, row) => sum + row.remainingPlates, 0)),
            physicalRemainingPlates: roundQuantity(items.reduce((sum, row) => sum + row.physicalRemainingPlates, 0)),
            carryForwardPlates: roundQuantity(items.reduce((sum, row) => sum + row.carryForwardPlates, 0)),
            wastagePlates: roundQuantity(items.reduce((sum, row) => sum + row.wastagePlates, 0)),
            staffConsumptionPlates: roundQuantity(items.reduce((sum, row) => sum + row.staffConsumptionPlates, 0)),
            complimentaryPlates: roundQuantity(items.reduce((sum, row) => sum + row.complimentaryPlates, 0)),
            otherConsumptionPlates: roundQuantity(items.reduce((sum, row) => sum + row.otherConsumptionPlates, 0)),
            differencePlates: roundQuantity(items.reduce((sum, row) => sum + row.differencePlates, 0)),
            unaccountedPlates: roundQuantity(items.reduce((sum, row) => sum + row.unaccountedPlates, 0)),
            productionCost: roundMoney(items.reduce((sum, row) => sum + row.productionCost, 0)),
            salesRevenue: roundMoney(items.reduce((sum, row) => sum + row.salesRevenue, 0)),
            costOfSoldFood: roundMoney(items.reduce((sum, row) => sum + row.costOfSoldFood, 0)),
            remainingCost: roundMoney(items.reduce((sum, row) => sum + row.remainingCost, 0)),
            wastageCost: roundMoney(items.reduce((sum, row) => sum + row.wastageCost, 0)),
            grossProfit: roundMoney(items.reduce((sum, row) => sum + row.salesRevenue - row.costOfSoldFood, 0)),
        },
        events: events.map((event) => ({
            ...event.toJSON(),
            actorName: actorNames.get(event.actorUserId) || null,
        })),
    };
};

const validateDraft = (body, basisRows, existingRows) => {
    if (!Array.isArray(body.items) || body.items.length > 500) {
        throw badRequest('items must be an array containing no more than 500 menu items.');
    }
    const basisByMenu = new Map(basisRows.map((row) => [row.menuItemId, row]));
    const existingByMenu = new Map(existingRows.map((row) => [row.menuItemId, row]));
    const received = new Set();
    return body.items.map((item, index) => {
        requireUuid(item?.menuItemId, `items[${index}].menuItemId`);
        if (received.has(item.menuItemId)) throw badRequest('A menu item may only appear once in the closing.');
        received.add(item.menuItemId);
        const basis = basisByMenu.get(item.menuItemId);
        if (!basis) throw badRequest('Closing items must come from this branch’s production or sales activity.');
        const previous = existingByMenu.get(item.menuItemId);
        const values = {
            physicalRemainingPlates: parseQuantity(
                item.physicalRemainingPlates ?? previous?.physicalRemainingPlates ?? num(previous?.remainingPlates),
                'physicalRemainingPlates',
            ),
            carryForwardPlates: parseQuantity(item.carryForwardPlates ?? num(previous?.carryForwardPlates), 'carryForwardPlates'),
            wastagePlates: parseQuantity(item.wastagePlates ?? num(previous?.wastagePlates), 'wastagePlates'),
            staffConsumptionPlates: parseQuantity(item.staffConsumptionPlates ?? num(previous?.staffConsumptionPlates), 'staffConsumptionPlates'),
            complimentaryPlates: parseQuantity(item.complimentaryPlates ?? num(previous?.complimentaryPlates), 'complimentaryPlates'),
            otherConsumptionPlates: parseQuantity(item.otherConsumptionPlates ?? num(previous?.otherConsumptionPlates), 'otherConsumptionPlates'),
        };
        const remainingAfterWastage = values.physicalRemainingPlates - values.wastagePlates;
        if (values.physicalRemainingPlates > basis.openingPlates + basis.producedPlates + QUANTITY_TOLERANCE) {
            throw badRequest(`Physical remaining plates for "${basis.name}" cannot exceed the available quantity.`);
        }
        if (values.wastagePlates > values.physicalRemainingPlates + QUANTITY_TOLERANCE) {
            throw badRequest(`Wastage plates for "${basis.name}" cannot exceed physical remaining plates.`);
        }
        if (values.carryForwardPlates > remainingAfterWastage + QUANTITY_TOLERANCE) {
            throw badRequest(`Carry-forward plates for "${basis.name}" cannot exceed remaining plates.`);
        }
        const carryForwardNotes = typeof item.carryForwardNotes === 'string'
            ? item.carryForwardNotes.trim()
            : previous?.carryForwardNotes || '';
        if (values.carryForwardPlates > 0 && !carryForwardNotes) {
            throw badRequest(`Storage and food-safety notes are required to carry forward "${basis.name}".`);
        }
        if (carryForwardNotes.length > 1000) throw badRequest('Carry-forward notes cannot exceed 1,000 characters.');
        const discrepancyReason = typeof item.discrepancyReason === 'string'
            ? item.discrepancyReason.trim()
            : previous?.discrepancyReason || '';
        const row = calculateRow(basis, { ...values, carryForwardNotes, discrepancyReason });
        if ((Math.abs(row.differencePlates) > QUANTITY_TOLERANCE ||
            Math.abs(row.unaccountedPlates) > QUANTITY_TOLERANCE) && !discrepancyReason) {
            throw badRequest(`A reason is required for the discrepancy on "${basis.name}".`);
        }
        return { ...row, carryForwardNotes: carryForwardNotes || null, discrepancyReason: discrepancyReason || null };
    });
};

export const saveProductionClosingDraft = async (body, actorUserId) => {
    requireBranch();
    const productionDate = validateDate(body.productionDate);
    const remarks = body.remarks === undefined ? null : String(body.remarks).trim();
    if (remarks && remarks.length > 2000) throw badRequest('Closing remarks cannot exceed 2,000 characters.');
    return sequelize.transaction(async (transaction) => {
        const day = await lockProductionDay(productionDate, transaction);
        if (day.isClosed || CLOSED_STATUSES.has(day.status)) {
            throw conflict('This production day is already submitted or closed and cannot be edited.');
        }
        const basisRows = await loadBasis(productionDate, transaction);
        const existingRows = await getSavedItems(productionDate, transaction);
        const rows = validateDraft(body, basisRows, existingRows);
        const rowByMenu = new Map(rows.map((row) => [row.menuItemId, row]));
        for (const basis of basisRows) {
            if (rowByMenu.has(basis.menuItemId)) continue;
            const previous = existingRows.find((item) => item.menuItemId === basis.menuItemId);
            const row = calculateRow(basis, previous);
            if ((Math.abs(row.differencePlates) > QUANTITY_TOLERANCE ||
                Math.abs(row.unaccountedPlates) > QUANTITY_TOLERANCE) && !row.discrepancyReason) {
                throw badRequest(`A reason is required for the discrepancy on "${basis.name}".`);
            }
            rowByMenu.set(basis.menuItemId, row);
        }
        const activeMenuIds = basisRows.map((row) => row.menuItemId);
        await ProductionDayItem.destroy({
            where: activeMenuIds.length
                ? { productionDate, menuItemId: { [Op.notIn]: activeMenuIds } }
                : { productionDate },
            transaction,
        });
        for (const basis of basisRows) {
            const row = rowByMenu.get(basis.menuItemId);
            const [item] = await ProductionDayItem.findOrCreate({
                where: { productionDate, menuItemId: basis.menuItemId },
                defaults: {
                    productionDate,
                    menuItemId: basis.menuItemId,
                    menuItemName: basis.name,
                    producedPlates: basis.producedPlates,
                    soldPlates: basis.soldPlates,
                    physicalRemainingPlates: row.physicalRemainingPlates,
                    wastagePlates: row.wastagePlates,
                    productionCost: basis.productionCost,
                    salesRevenue: basis.salesRevenue,
                    wastageCost: row.wastageCost,
                },
                transaction,
            });
            await item.update({
                menuItemName: basis.name,
                producedPlates: basis.producedPlates,
                soldPlates: basis.soldPlates,
                openingPlates: basis.openingPlates,
                physicalRemainingPlates: row.physicalRemainingPlates,
                remainingPlates: row.remainingPlates,
                carryForwardPlates: row.carryForwardPlates,
                wastagePlates: row.wastagePlates,
                staffConsumptionPlates: row.staffConsumptionPlates,
                complimentaryPlates: row.complimentaryPlates,
                otherConsumptionPlates: row.otherConsumptionPlates,
                differencePlates: row.differencePlates,
                carryForwardNotes: row.carryForwardNotes,
                discrepancyReason: row.discrepancyReason,
                productionCost: basis.productionCost,
                salesRevenue: basis.salesRevenue,
                wastageCost: row.wastageCost,
            }, { transaction });
        }
        const savedRows = await buildClosingRows(productionDate, transaction);
        day.status = 'closing_pending';
        day.rejectionReason = null;
        day.closingRemarks = remarks;
        await day.save({ transaction });
        await ProductionDayClosingEvent.create({
            productionDate,
            action: 'draft_saved',
            actorUserId,
            reason: remarks,
            snapshot: { items: snapshotRows(savedRows) },
        }, { transaction });
        return { productionDate, status: day.status, items: savedRows };
    });
};

export const submitProductionClosing = async (body, actorUserId) => {
    requireBranch();
    const productionDate = validateDate(body.productionDate);
    return sequelize.transaction(async (transaction) => {
        const day = await lockProductionDay(productionDate, transaction);
        if (day.isClosed || !['closing_pending', 'rejected', 'reopened'].includes(day.status)) {
            throw conflict('Save the closing as a draft before submitting it for approval.');
        }
        const rows = await buildClosingRows(productionDate, transaction);
        const savedRows = await getSavedItems(productionDate, transaction);
        if (rows.length !== savedRows.length) {
            throw conflict('Save a closing entry for every item with production or sales activity before submission.');
        }
        const discrepancies = rows.filter((row) =>
            Math.abs(row.differencePlates) > QUANTITY_TOLERANCE ||
            Math.abs(row.unaccountedPlates) > QUANTITY_TOLERANCE);
        if (discrepancies.length) {
            throw conflict(`Reconciliation must be zero before submission: ${discrepancies.map((row) => row.menuItemName).join(', ')}.`);
        }
        day.status = 'submitted';
        day.submittedAt = new Date();
        day.submittedBy = actorUserId;
        day.rejectionReason = null;
        await day.save({ transaction });
        const event = await ProductionDayClosingEvent.create({
            productionDate,
            action: 'submitted',
            actorUserId,
            snapshot: { items: snapshotRows(rows) },
        }, { transaction });
        const admins = await activeUsers({ role: 'admin' }, transaction);
        await sendNotification({
            title: 'Production closing submitted',
            message: `Production closing for ${productionDate} is awaiting Admin approval.`,
            category: 'production',
            targetRole: 'admin',
            recipients: admins,
            createdBy: actorUserId,
            actionUrl: `/admin/production/closing-approvals?date=${productionDate}`,
        }, transaction);
        return { productionDate, status: day.status, submittedAt: day.submittedAt, eventId: event.id };
    });
};

export const listPendingProductionClosings = async () => {
    const days = await ProductionDay.findAll({
        where: { status: 'submitted' },
        order: [['submittedAt', 'ASC'], ['productionDate', 'ASC']],
        limit: 100,
    });
    return Promise.all(days.map((day) => runWithBranchContext(day.branchId, async () => {
        const closing = await getProductionClosing({ productionDate: day.productionDate });
        return {
            ...closing,
            submittedBy: day.submittedBy,
            submittedAt: day.submittedAt,
        };
    })));
};

const createCarryForwardRecord = async ({ row, sourceDate, destinationDate, event, managerId, adminId, transaction }) => {
    const carryQuantity = row.carryForwardPlates;
    if (carryQuantity <= 0) return null;
    const sourceRecords = await ProductionRecord.findAll({
        where: {
            productionDate: sourceDate,
            menuItemId: row.menuItemId,
            status: 'confirmed',
        },
        order: [['createdAt', 'DESC'], ['id', 'DESC']],
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    const sourceRecord = sourceRecords[0];
    if (!sourceRecord) throw conflict(`No production cost history is available for "${row.menuItemName}".`);
    const totalAvailable = row.openingPlates + row.producedPlates;
    const costPerPlate = totalAvailable > 0 ? roundMoney(row.averageCostPerPlate) : num(sourceRecord.costPerPlate);
    const totalCost = roundMoney(carryQuantity * costPerPlate);
    const id = crypto.randomUUID();
    const reference = `CF-${destinationDate.replace(/-/g, '')}-${id.slice(0, 8).toUpperCase()}`;
    const idempotencyKey = `cf:${event.id}:${row.menuItemId}`;
    const requestHash = crypto.createHash('sha256')
        .update(JSON.stringify({ eventId: event.id, row, sourceDate, destinationDate }))
        .digest('hex');
    const record = await ProductionRecord.create({
        id,
        reference,
        idempotencyKey,
        requestHash,
        menuItemId: row.menuItemId,
        recipeVersionId: sourceRecord.recipeVersionId,
        productionDate: destinationDate,
        isCarryForward: true,
        sourceProductionDate: sourceDate,
        productionQuantity: carryQuantity,
        productionUnit: 'plate',
        expectedPlateCount: carryQuantity,
        actualPlateCount: carryQuantity,
        sellingPricePerPlate: sourceRecord.sellingPricePerPlate,
        totalIngredientCost: totalCost,
        additionalCost: 0,
        totalProductionCost: totalCost,
        costPerKg: null,
        costPerPlate,
        notes: `Approved carry-forward from ${sourceDate}; closing event ${event.id}.`,
        preparedBy: sourceRecord.preparedBy || managerId,
        status: 'confirmed',
    }, { transaction });
    const [carryForward, created] = await ProductionCarryForward.findOrCreate({
        where: {
            sourceProductionDate: sourceDate,
            destinationProductionDate: destinationDate,
            menuItemId: row.menuItemId,
        },
        defaults: {
            sourceProductionDate: sourceDate,
            destinationProductionDate: destinationDate,
            menuItemId: row.menuItemId,
            productionRecordId: record.id,
            closingEventId: event.id,
            quantity: carryQuantity,
            costPerPlate,
            requestedBy: managerId,
            approvedBy: adminId,
            status: 'approved',
        },
        transaction,
    });
    if (!created) {
        if (carryForward.status !== 'reversed') {
            throw conflict(`Carry-forward for "${row.menuItemName}" has already been approved.`);
        }
        await carryForward.update({
            productionRecordId: record.id,
            closingEventId: event.id,
            quantity: carryQuantity,
            costPerPlate,
            requestedBy: managerId,
            approvedBy: adminId,
            status: 'approved',
        }, { transaction });
    }
    return { record, carryForward };
};

export const approveProductionClosing = async ({ branchId, productionDate, actorUserId }) => {
    requireUuid(branchId, 'branchId');
    validateDate(productionDate);
    const branch = await Branch.findByPk(branchId);
    if (!branch) throw notFound('The selected branch was not found.');
    return runWithBranchContext(branchId, () => sequelize.transaction(async (transaction) => {
        const day = await lockProductionDay(productionDate, transaction);
        if (day.isClosed || day.status !== 'submitted') {
            throw conflict('Only a submitted production closing can be approved.');
        }
        const rows = await buildClosingRows(productionDate, transaction);
        const savedRows = await getSavedItems(productionDate, transaction);
        if (rows.length !== savedRows.length || rows.some((row) =>
            Math.abs(row.differencePlates) > QUANTITY_TOLERANCE ||
            Math.abs(row.unaccountedPlates) > QUANTITY_TOLERANCE)) {
            throw conflict('The submitted closing no longer reconciles. Reopen it for correction before approval.');
        }
        const hasCarryForward = rows.some((row) => row.carryForwardPlates > 0);
        const destinationDate = nextDate(productionDate);
        if (hasCarryForward) {
            const destinationDay = await lockProductionDay(destinationDate, transaction);
            if (destinationDay.isClosed || CLOSED_STATUSES.has(destinationDay.status)) {
                throw conflict('Carry-forward cannot be approved because the next production day is already submitted or closed.');
            }
        }
        const event = await ProductionDayClosingEvent.create({
            productionDate,
            action: 'approved',
            actorUserId,
            snapshot: { items: snapshotRows(rows), destinationDate },
        }, { transaction });
        for (const row of rows) {
            await createCarryForwardRecord({
                row,
                sourceDate: productionDate,
                destinationDate,
                event,
                managerId: day.submittedBy,
                adminId: actorUserId,
                transaction,
            });
            const item = savedRows.find((saved) => saved.menuItemId === row.menuItemId);
            await item.update({
                menuItemName: row.menuItemName,
                producedPlates: row.producedPlates,
                soldPlates: row.soldPlates,
                openingPlates: row.openingPlates,
                physicalRemainingPlates: row.physicalRemainingPlates,
                remainingPlates: row.remainingPlates,
                carryForwardPlates: row.carryForwardPlates,
                wastagePlates: row.wastagePlates,
                staffConsumptionPlates: row.staffConsumptionPlates,
                complimentaryPlates: row.complimentaryPlates,
                otherConsumptionPlates: row.otherConsumptionPlates,
                differencePlates: row.differencePlates,
                productionCost: row.productionCost,
                salesRevenue: row.salesRevenue,
                wastageCost: row.wastageCost,
            }, { transaction });
        }
        day.status = 'closed';
        day.isClosed = true;
        day.closedAt = new Date();
        day.closedBy = actorUserId;
        day.approvedAt = day.closedAt;
        day.approvedBy = actorUserId;
        day.totalProducedPlates = roundQuantity(rows.reduce((sum, row) => sum + row.producedPlates, 0));
        day.totalSoldPlates = roundQuantity(rows.reduce((sum, row) => sum + row.soldPlates, 0));
        day.totalWastagePlates = roundQuantity(rows.reduce((sum, row) => sum + row.wastagePlates, 0));
        day.totalProductionCost = roundMoney(rows.reduce((sum, row) => sum + row.productionCost, 0));
        day.totalSalesRevenue = roundMoney(rows.reduce((sum, row) => sum + row.salesRevenue, 0));
        day.totalWastageCost = roundMoney(rows.reduce((sum, row) => sum + row.wastageCost, 0));
        await day.save({ transaction });
        const managers = await activeUsers({ role: 'manager', branchId }, transaction);
        await sendNotification({
            title: 'Production closing approved',
            message: `Production closing for ${productionDate} was approved by Admin.`,
            category: 'production',
            targetRole: 'manager',
            recipients: managers,
            createdBy: actorUserId,
            actionUrl: `/admin/production/daily-closing?date=${productionDate}`,
        }, transaction);
        return { productionDate, branchId, status: day.status, approvedAt: day.approvedAt, carryForwardDate: destinationDate };
    }));
};

export const rejectProductionClosing = async ({ branchId, productionDate, actorUserId, reason }) => {
    requireUuid(branchId, 'branchId');
    validateDate(productionDate);
    const rejectionReason = requireReason(reason, 'A rejection reason');
    const branch = await Branch.findByPk(branchId);
    if (!branch) throw notFound('The selected branch was not found.');
    return runWithBranchContext(branchId, () => sequelize.transaction(async (transaction) => {
        const day = await lockProductionDay(productionDate, transaction);
        if (day.isClosed || day.status !== 'submitted') {
            throw conflict('Only a submitted production closing can be rejected.');
        }
        const rows = await buildClosingRows(productionDate, transaction);
        day.status = 'rejected';
        day.rejectionReason = rejectionReason;
        await day.save({ transaction });
        await ProductionDayClosingEvent.create({
            productionDate,
            action: 'rejected',
            actorUserId,
            reason: rejectionReason,
            snapshot: { items: snapshotRows(rows) },
        }, { transaction });
        const managers = await activeUsers({ role: 'manager', branchId }, transaction);
        await sendNotification({
            title: 'Production closing requires correction',
            message: `Production closing for ${productionDate} was rejected: ${rejectionReason}`,
            category: 'production',
            targetRole: 'manager',
            recipients: managers,
            createdBy: actorUserId,
            actionUrl: `/admin/production/daily-closing?date=${productionDate}`,
        }, transaction);
        return { productionDate, branchId, status: day.status, rejectionReason };
    }));
};

export const reopenProductionClosing = async ({ branchId, productionDate, actorUserId, reason }) => {
    requireUuid(branchId, 'branchId');
    validateDate(productionDate);
    const reopenReason = requireReason(reason, 'A reopening reason');
    const branch = await Branch.findByPk(branchId);
    if (!branch) throw notFound('The selected branch was not found.');
    return runWithBranchContext(branchId, () => sequelize.transaction(async (transaction) => {
        const day = await lockProductionDay(productionDate, transaction);
        if (!day.isClosed || day.status !== 'closed') throw conflict('Only a closed production day can be reopened.');
        const carryForwards = await ProductionCarryForward.findAll({
            where: { sourceProductionDate: productionDate, status: 'approved' },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        for (const carryForward of carryForwards) {
            const destinationDay = await lockProductionDay(carryForward.destinationProductionDate, transaction);
            if (destinationDay.isClosed || CLOSED_STATUSES.has(destinationDay.status)) {
                throw conflict('A carry-forward cannot be reversed because its destination day is submitted or closed.');
            }
            const sales = await ProductionSaleItem.findAll({
                where: { productionRecordId: carryForward.productionRecordId },
                attributes: ['id'],
                include: [saleItemInclude],
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (sales.length) {
                throw conflict('A carry-forward has already been sold and cannot be reversed. Record an authorized adjustment instead.');
            }
            const record = await ProductionRecord.findByPk(carryForward.productionRecordId, {
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (record) await record.update({ status: 'cancelled' }, { transaction });
            await carryForward.update({ status: 'reversed' }, { transaction });
        }
        day.status = 'reopened';
        day.isClosed = false;
        day.reopenedAt = new Date();
        day.reopenedBy = actorUserId;
        day.reopenReason = reopenReason;
        await day.save({ transaction });
        await ProductionDayClosingEvent.create({
            productionDate,
            action: 'reopened',
            actorUserId,
            reason: reopenReason,
            snapshot: {
                items: snapshotRows(await buildClosingRows(productionDate, transaction)),
                reversedCarryForwards: carryForwards.map((row) => ({
                    id: row.id,
                    destinationProductionDate: row.destinationProductionDate,
                    quantity: num(row.quantity),
                })),
            },
        }, { transaction });
        return { productionDate, branchId, status: day.status, reopenReason };
    }));
};
