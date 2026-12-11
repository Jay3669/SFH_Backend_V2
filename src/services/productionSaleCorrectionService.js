import crypto from 'node:crypto';
import { Op, UniqueConstraintError } from 'sequelize';
import database from '../config/database.js';
import {
    CashDrawer,
    CashDrawerTransaction,
    MenuItem,
    ProductionDay,
    ProductionRecord,
    ProductionSale,
    ProductionSaleCorrection,
    ProductionSaleItem,
    User,
} from '../models/index.js';
import { StockItem, StockMovement } from '../models/stock.model.js';
import { Notification, NotificationRecipient } from '../models/notification.model.js';
import { toScaledInteger } from '../utils/productionMath.js';
import { getBranchId } from '../utils/branchContext.js';
import {
    validateBillCorrectionDecisionInput,
    validateCreateBillCorrectionInput,
    validateListBillCorrectionsQuery,
    validateListProductionSalesQuery,
    validateSettleBillCorrectionInput,
} from '../validators/productionSaleCorrectionValidator.js';

const TENDERS = ['cash', 'card', 'upi'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MONEY_CENTS = 99_999_999_999_999n;
const uuid = () => crypto.randomUUID();
const cents = (value, label = 'Amount') => toScaledInteger(value ?? 0, 2, label);
const signedCents = (value, label = 'Amount') => {
    const amount = Number(value ?? 0);
    return amount < 0
        ? -toScaledInteger(Math.abs(amount), 2, label)
        : toScaledInteger(amount, 2, label);
};
const fromCents = (value) => Number(value) / 100;
const error = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });
const getBranchIdOrThrow = () => {
    const branchId = getBranchId();
    if (!branchId) throw error(409, 'Select a branch before accessing bills.', 'BRANCH_REQUIRED');
    return branchId;
};
const plain = (record) => record?.toJSON ? record.toJSON() : record;
const assertId = (id, label) => {
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
        throw error(400, `A valid ${label} ID is required.`, 'VALIDATION_ERROR');
    }
};
const lotGrossCents = (lot) => {
    const quantityMilli = BigInt(Math.round(Number(lot.quantity) * 1_000));
    return (lot.unitPriceCents * quantityMilli + 500n) / 1_000n;
};

const findSale = async (saleId, transaction, lock = false) => {
    assertId(saleId, 'bill');
    const sale = await ProductionSale.findByPk(saleId, {
        include: [{ model: ProductionSaleItem, as: 'items' }],
        transaction,
        ...(lock && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
    });
    if (!sale) throw error(404, 'Bill not found in the selected branch.', 'BILL_NOT_FOUND');
    return sale;
};

const assertNoPendingPaymentSettlement = async (saleId, transaction) => {
    const pending = await ProductionSaleCorrection.findOne({
        where: { saleId, status: 'approved', settlementStatus: 'pending' },
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (pending) {
        throw error(
            409,
            'Settle the previous bill payment adjustment before requesting or applying another correction.',
            'SETTLEMENT_PENDING',
        );
    }
};

const snapshot = (sale) => {
    const value = plain(sale);
    return {
        ...value,
        items: (value.items || []).map((item) => plain(item)),
    };
};

const validateCorrection = (result) => {
    if (result.error) throw error(400, result.error, 'VALIDATION_ERROR');
    return result.value;
};

const assertDateUnlocked = async (productionDate, transaction) => {
    const day = await ProductionDay.findOne({
        where: { productionDate },
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (day?.isClosed) {
        throw error(409, 'Item quantities cannot be changed after the production day is closed.', 'PRODUCTION_DAY_CLOSED');
    }
};

const addPaymentChangeRows = (before = {}, after = {}) => TENDERS.flatMap((method) => {
    const change = cents(after[method]) - cents(before[method]);
    return change ? [{ method, amount: fromCents(change) }] : [];
});

const rescalePaymentBreakdown = (breakdown, totalCents) => {
    const original = TENDERS.map((method, index) => ({
        method,
        index,
        amount: cents(breakdown[method]),
    })).filter((row) => row.amount > 0n);
    const originalTotal = original.reduce((sum, row) => sum + row.amount, 0n);
    if (totalCents === 0n || originalTotal === 0n) return {};
    let remaining = totalCents;
    const scaled = original.map((row) => {
        const numerator = totalCents * row.amount;
        const amount = numerator / originalTotal;
        remaining -= amount;
        return { ...row, amount, remainder: numerator % originalTotal };
    });
    const priority = [...scaled].sort((a, b) => a.remainder === b.remainder
        ? a.index - b.index
        : a.remainder > b.remainder ? -1 : 1);
    for (const row of priority) {
        if (remaining === 0n) break;
        row.amount += 1n;
        remaining -= 1n;
    }
    return Object.fromEntries(scaled.filter((row) => row.amount > 0n)
        .map((row) => [row.method, fromCents(row.amount)]));
};

export const allocateCorrectedSaleLots = async ({ sale, correctedItems, transaction }) => {
    const oldItems = (sale.items || []).map(plain);
    const oldByMenu = new Map();
    for (const item of oldItems) {
        const current = oldByMenu.get(item.menuItemId) || {
            menuItemId: item.menuItemId,
            quantity: 0,
            unitPrice: item.unitPrice,
        };
        current.quantity += Number(item.quantity);
        oldByMenu.set(item.menuItemId, current);
    }
    const menuIds = correctedItems.map((item) => item.menuItemId);
    const menus = menuIds.length ? await MenuItem.findAll({
        where: { id: menuIds },
        transaction,
        lock: transaction.LOCK.UPDATE,
        order: [['id', 'ASC']],
    }) : [];
    const existingMenuIds = new Set(oldByMenu.keys());
    if (menus.length !== menuIds.length ||
        menus.some((menu) => !menu.isActive && !existingMenuIds.has(menu.id))) {
        throw error(409, 'One or more corrected menu items are inactive or unavailable.', 'MENU_ITEM_UNAVAILABLE');
    }
    const menuById = new Map(menus.map((menu) => [menu.id, menu]));
    const stockItemIds = [...new Set(menus
        .filter((menu) => menu.fulfillmentType === 'stock')
        .map((menu) => menu.stockItemId))];
    const stockItems = stockItemIds.length
        ? await StockItem.findAll({
            where: { id: stockItemIds, isActive: true },
            transaction,
            lock: transaction.LOCK.UPDATE,
            order: [['id', 'ASC']],
        })
        : [];
    const stockById = new Map(stockItems.map((item) => [item.id, item]));
    if (stockItems.length !== stockItemIds.length) {
        throw error(409, 'A stock-backed menu variant is not linked to active branch inventory.', 'MENU_ITEM_UNAVAILABLE');
    }
    const records = menuIds.length ? await ProductionRecord.findAll({
        where: { productionDate: sale.productionDate, status: 'confirmed', menuItemId: menuIds },
        transaction,
        lock: transaction.LOCK.UPDATE,
        order: [['createdAt', 'ASC'], ['id', 'ASC']],
    }) : [];
    const recordIds = records.map((record) => record.id);
    const otherSales = recordIds.length ? await ProductionSaleItem.findAll({
        where: { productionRecordId: { [Op.in]: recordIds }, saleId: { [Op.ne]: sale.id } },
        attributes: ['productionRecordId', 'quantity'],
        transaction,
    }) : [];
    const soldByRecord = new Map();
    for (const item of otherSales) {
        soldByRecord.set(
            item.productionRecordId,
            (soldByRecord.get(item.productionRecordId) || 0) + Number(item.quantity),
        );
    }
    const lots = [];
    for (const corrected of correctedItems) {
        const menuItem = menuById.get(corrected.menuItemId);
        const old = oldByMenu.get(corrected.menuItemId);
        if (menuItem.fulfillmentType === 'stock') {
            const stockItem = stockById.get(menuItem.stockItemId);
            lots.push({
                productionRecordId: null,
                menuItemId: menuItem.id,
                menuItemName: menuItem.name,
                quantity: corrected.quantity,
                unitPriceCents: cents(old?.unitPrice ?? menuItem.price, 'Unit price'),
                costPerPlateCents: cents(stockItem.unitCost, 'Stock unit cost'),
                stockItemId: stockItem.id,
            });
            continue;
        }
        let remaining = BigInt(corrected.quantity) * 1_000n;
        const matchingRecords = records.filter((record) => record.menuItemId === corrected.menuItemId);
        for (const record of matchingRecords) {
            const produced = toScaledInteger(
                record.actualPlateCount ?? record.expectedPlateCount,
                3,
                'Produced plates',
            );
            const alreadySold = toScaledInteger(soldByRecord.get(record.id) || 0, 3, 'Sold plates');
            const available = produced - alreadySold;
            if (available <= 0n) continue;
            const quantityMilli = available < remaining ? available : remaining;
            lots.push({
                productionRecordId: record.id,
                menuItemId: menuItem.id,
                menuItemName: menuItem.name,
                quantity: Number(quantityMilli) / 1_000,
                unitPriceCents: cents(old?.unitPrice ?? menuItem.price, 'Unit price'),
                costPerPlateCents: cents(record.costPerPlate, 'Production cost per plate'),
            });
            remaining -= quantityMilli;
            if (remaining === 0n) break;
        }
        if (remaining > 0n) throw error(409, `Not enough available plates for "${menuItem.name}".`, 'INSUFFICIENT_PRODUCTION');
    }
    return lots;
};

const calculateDiscounts = (lots, subtotalCents, discountCents) => {
    const lines = lots.map((lot, index) => {
        const grossCents = lotGrossCents(lot);
        const numerator = subtotalCents > 0n ? discountCents * grossCents : 0n;
        return {
            ...lot,
            grossCents,
            discountCents: subtotalCents > 0n ? numerator / subtotalCents : 0n,
            remainder: subtotalCents > 0n ? numerator % subtotalCents : 0n,
            index,
        };
    });
    let remaining = discountCents - lines.reduce((sum, line) => sum + line.discountCents, 0n);
    const priority = [...lines].sort((a, b) => a.remainder === b.remainder
        ? a.index - b.index
        : a.remainder > b.remainder ? -1 : 1);
    for (const line of priority) {
        if (remaining === 0n) break;
        line.discountCents += 1n;
        remaining -= 1n;
    }
    return lines;
};

const normalizePayment = (sale, changes, totalCents) => {
    const originalBreakdown = sale.paymentBreakdown || {};
    if (sale.paymentStatus === 'cancelled') {
        return { paymentMethod: sale.paymentMethod, paymentBreakdown: {}, cashReceivedCents: 0n };
    }
    let paymentMethod = changes.paymentMethod ?? sale.paymentMethod;
    let paymentBreakdown = changes.paymentBreakdown ?? originalBreakdown;
    if (changes.paymentMethod && !changes.paymentBreakdown) {
        if (changes.paymentMethod === 'split') {
            throw error(400, 'Provide tender amounts when changing a bill to split payment.', 'VALIDATION_ERROR');
        }
        paymentBreakdown = { [changes.paymentMethod]: fromCents(totalCents) };
    } else if (changes.paymentBreakdown && !changes.paymentMethod) {
        const methods = Object.keys(changes.paymentBreakdown);
        paymentMethod = methods.length === 1 ? methods[0] : 'split';
    } else if (!changes.paymentBreakdown && !changes.paymentMethod) {
        const originalTotal = Object.values(originalBreakdown).reduce((sum, amount) => sum + cents(amount), 0n);
        if (originalTotal !== totalCents) {
            paymentBreakdown = rescalePaymentBreakdown(originalBreakdown, totalCents);
        }
    }
    const tenderTotal = Object.values(paymentBreakdown).reduce((sum, amount) => sum + cents(amount), 0n);
    if (tenderTotal !== totalCents) {
        throw error(400, 'Corrected payment tenders must equal the corrected bill total.', 'PAYMENT_TOTAL_MISMATCH');
    }
    if (paymentMethod !== 'split' && Object.keys(paymentBreakdown).length !== 1) {
        throw error(400, 'Choose split payment when the bill has multiple tender types.', 'VALIDATION_ERROR');
    }
    if (paymentMethod === 'split' && Object.keys(paymentBreakdown).length < 2) {
        throw error(400, 'Split payment must include at least two tender types.', 'VALIDATION_ERROR');
    }
    const cashTenderCents = cents(paymentBreakdown.cash);
    const cashReceivedCents = changes.cashReceived === undefined
        ? cents(sale.cashReceived)
        : cents(changes.cashReceived);
    if (changes.cashReceived !== undefined && cashReceivedCents < cashTenderCents) {
        throw error(400, 'Cash received cannot be below the corrected cash tender amount.', 'VALIDATION_ERROR');
    }
    return { paymentMethod, paymentBreakdown, cashReceivedCents };
};

const adjustStockForCorrectedSale = async (sale, oldItems, lots, actorUserId, transaction) => {
    const oldQuantityByMenu = new Map();
    for (const item of oldItems) {
        oldQuantityByMenu.set(
            item.menuItemId,
            (oldQuantityByMenu.get(item.menuItemId) || 0) + Number(item.quantity),
        );
    }
    const newQuantityByMenu = new Map();
    for (const lot of lots) {
        if (lot.productionRecordId !== null) continue;
        newQuantityByMenu.set(
            lot.menuItemId,
            (newQuantityByMenu.get(lot.menuItemId) || 0) + Number(lot.quantity),
        );
    }
    const menuIds = [...new Set([...oldQuantityByMenu.keys(), ...newQuantityByMenu.keys()])];
    const menuItems = menuIds.length
        ? await MenuItem.findAll({
            where: { id: menuIds, fulfillmentType: 'stock' },
            transaction,
            lock: transaction.LOCK.UPDATE,
        })
        : [];
    const demandByStockItem = new Map();
    for (const menuItem of menuItems) {
        const change = (newQuantityByMenu.get(menuItem.id) || 0) -
            (oldQuantityByMenu.get(menuItem.id) || 0);
        if (!change) continue;
        const current = demandByStockItem.get(menuItem.stockItemId) || {
            change: 0,
            menuItemNames: [],
        };
        current.change += change;
        current.menuItemNames.push(menuItem.name);
        demandByStockItem.set(menuItem.stockItemId, current);
    }
    const stockItemIds = [...demandByStockItem.keys()].sort();
    if (!stockItemIds.length) return;
    const stockItems = await StockItem.findAll({
        where: { id: stockItemIds },
        transaction,
        lock: transaction.LOCK.UPDATE,
        order: [['id', 'ASC']],
    });
    if (stockItems.length !== stockItemIds.length) {
        throw error(409, 'Branch inventory for a stock-backed variant is unavailable.', 'STOCK_UNAVAILABLE');
    }
    for (const stockItem of stockItems) {
        const { change } = demandByStockItem.get(stockItem.id);
        const currentQuantity = Number(stockItem.quantity);
        const nextQuantity = currentQuantity - change;
        if (nextQuantity < 0) {
            throw error(409, `Not enough stock of "${stockItem.name}" for this bill correction.`, 'INSUFFICIENT_STOCK');
        }
        const movementQuantity = Math.abs(change);
        if (!movementQuantity) continue;
        await stockItem.update({ quantity: nextQuantity }, { transaction });
        await StockMovement.create({
            stockItemId: stockItem.id,
            type: change > 0 ? 'out' : 'in',
            quantity: movementQuantity,
            unitCost: stockItem.unitCost,
            change: change > 0 ? -movementQuantity : movementQuantity,
            beforeQuantity: currentQuantity,
            afterQuantity: nextQuantity,
            unit: stockItem.unit,
            reason: `POS bill correction ${sale.reference}`,
            actorUserId,
            referenceType: 'sale',
            referenceId: sale.id,
            totalCost: fromCents(cents(stockItem.unitCost) * BigInt(Math.round(movementQuantity * 1000)) / 1_000n),
        }, { transaction });
    }
};

const applyCorrection = async (sale, changes, transaction, actorUserId) => {
    const currentSale = plain(sale);
    const oldItems = (currentSale.items || []).map(plain);
    const voidBill = Boolean(changes.voidBill);
    const itemCorrection = changes.items !== undefined || voidBill;
    if (itemCorrection) await assertDateUnlocked(currentSale.productionDate, transaction);
    if (currentSale.paymentStatus === 'cancelled') {
        throw error(409, 'A cancelled bill cannot be corrected again.', 'BILL_ALREADY_CANCELLED');
    }
    const correctedItems = voidBill
        ? []
        : changes.items?.filter((item) => item.quantity > 0);
    if (changes.items && !voidBill && !correctedItems.length) {
        throw error(400, 'A bill must keep at least one item unless it is voided.', 'VALIDATION_ERROR');
    }
    const lots = itemCorrection
        ? correctedItems.length
            ? await allocateCorrectedSaleLots({ sale: currentSale, correctedItems, transaction })
            : []
        : oldItems.map((item) => ({
            productionRecordId: item.productionRecordId,
            menuItemId: item.menuItemId,
            menuItemName: item.menuItemName,
            quantity: Number(item.quantity),
            unitPriceCents: cents(item.unitPrice, 'Unit price'),
            costPerPlateCents: cents(item.costPerPlate, 'Production cost per plate'),
        }));
    const subtotalCents = lots.reduce((sum, lot) => sum + lotGrossCents(lot), 0n);
    const discountCents = voidBill ? 0n : cents(changes.discountAmount ?? currentSale.discountAmount);
    if (discountCents > subtotalCents) {
        throw error(400, 'Discount cannot exceed the corrected item subtotal.', 'VALIDATION_ERROR');
    }
    const discountedSubtotal = subtotalCents - discountCents;
    const taxRateHundredths = cents(currentSale.taxRate);
    const taxCents = voidBill ? 0n : (discountedSubtotal * taxRateHundredths + 5_000n) / 10_000n;
    const packingCents = voidBill
        ? 0n
        : cents(changes.packingCharge ?? currentSale.packingCharge);
    if (currentSale.orderType === 'dine_in' && packingCents !== 0n) {
        throw error(400, 'Dine-in bills cannot include a packing charge.', 'VALIDATION_ERROR');
    }
    const additionalCharges = voidBill ? [] : (currentSale.additionalCharges || []).map((charge) => {
        const configured = cents(charge.configuredAmount ?? charge.amount);
        const amountCents = charge.calculationType === 'percentage'
            ? (discountedSubtotal * configured + 5_000n) / 10_000n
            : cents(charge.amount);
        return { ...charge, amount: fromCents(amountCents) };
    });
    const additionalCents = additionalCharges.reduce((sum, charge) => sum + cents(charge.amount), 0n);
    const totalCents = voidBill ? 0n : discountedSubtotal + taxCents + packingCents + additionalCents;
    if (totalCents > MAX_MONEY_CENTS) throw error(400, 'Corrected bill exceeds the supported total.', 'VALIDATION_ERROR');
    const payment = normalizePayment(currentSale, changes, totalCents);
    const paymentChanges = addPaymentChangeRows(currentSale.paymentBreakdown || {}, payment.paymentBreakdown);
    const discountedLots = calculateDiscounts(lots, subtotalCents, discountCents);
    if (itemCorrection) {
        await adjustStockForCorrectedSale(currentSale, oldItems, discountedLots, actorUserId, transaction);
        await ProductionSaleItem.destroy({ where: { saleId: currentSale.id }, transaction });
        if (discountedLots.length) {
            await ProductionSaleItem.bulkCreate(discountedLots.map((line) => ({
                saleId: currentSale.id,
                productionRecordId: line.productionRecordId,
                menuItemId: line.menuItemId,
                menuItemName: line.menuItemName,
                quantity: line.quantity,
                unitPrice: fromCents(line.unitPriceCents),
                costPerPlate: fromCents(line.costPerPlateCents),
                discountAmount: fromCents(line.discountCents),
                totalPrice: fromCents(line.grossCents - line.discountCents),
            })), { transaction });
        }
    }
    await sale.update({
        subtotal: fromCents(voidBill ? 0n : subtotalCents),
        discountAmount: fromCents(discountCents),
        taxAmount: fromCents(taxCents),
        packingCharge: fromCents(packingCents),
        additionalCharges,
        totalAmount: fromCents(totalCents),
        paymentMethod: payment.paymentMethod,
        paymentBreakdown: payment.paymentBreakdown,
        cashReceived: fromCents(payment.cashReceivedCents),
        changeGiven: changes.cashReceived === undefined
            ? currentSale.changeGiven
            : fromCents(payment.cashReceivedCents - cents(payment.paymentBreakdown.cash)),
        paymentStatus: voidBill ? 'cancelled' : 'completed',
    }, { transaction });
    return {
        appliedChanges: { ...changes, voidBill: voidBill || undefined },
        paymentChanges,
        sale: await findSale(currentSale.id, transaction),
    };
};

const createAdminNotification = async ({ correction, sale, branchId, transaction }) => {
    const admins = await User.findAll({
        where: { role: 'admin', isActive: true },
        attributes: ['id'],
        transaction,
    });
    const notification = await Notification.create({
        title: 'Bill correction request',
        message: `Manager requested a correction for bill ${sale.reference}: ${correction.reason}`,
        category: 'billing',
        targetRole: 'admin',
        actionUrl: `/admin/production/bills?correction=${correction.id}&branchId=${branchId}`,
        createdBy: correction.requestedByUserId,
    }, { transaction });
    if (admins.length) {
        await NotificationRecipient.bulkCreate(admins.map((admin) => ({
            notificationId: notification.id,
            userId: admin.id,
        })), { transaction, ignoreDuplicates: true });
    }
};

export const listProductionSales = async (query) => {
    getBranchIdOrThrow();
    const input = validateCorrection(validateListProductionSalesQuery(query));
    const where = {
        productionDate: { [Op.between]: [input.from, input.to] },
    };
    if (input.paymentStatus !== 'all') where.paymentStatus = input.paymentStatus;
    if (input.search) where.reference = { [Op.iLike]: `%${input.search.replace(/[%_]/g, '\\$&')}%` };
    const result = await ProductionSale.findAndCountAll({
        where,
        include: [{ model: ProductionSaleItem, as: 'items' }],
        limit: input.limit,
        offset: (input.page - 1) * input.limit,
        order: [['createdAt', 'DESC']],
        distinct: true,
    });
    return {
        bills: result.rows.map(snapshot),
        pagination: {
            page: input.page,
            limit: input.limit,
            total: result.count,
            totalPages: Math.ceil(result.count / input.limit),
        },
    };
};

export const getProductionSaleDetails = async (saleId) => {
    getBranchIdOrThrow();
    const sale = await findSale(saleId);
    const corrections = await ProductionSaleCorrection.findAll({
        where: { saleId },
        order: [['createdAt', 'DESC']],
    });
    const userIds = [...new Set(corrections.flatMap((correction) => [
        correction.requestedByUserId,
        correction.reviewedByUserId,
        correction.settledByUserId,
    ]).filter(Boolean))];
    const users = userIds.length
        ? await User.findAll({ where: { id: userIds }, attributes: ['id', 'firstName', 'lastName'] })
        : [];
    const names = new Map(users.map((user) => [
        user.id,
        [user.firstName, user.lastName].filter(Boolean).join(' '),
    ]));
    return {
        ...snapshot(sale),
        corrections: corrections.map((correction) => ({
            ...plain(correction),
            requestedByName: names.get(correction.requestedByUserId) || 'Staff',
            reviewedByName: names.get(correction.reviewedByUserId) || null,
            settledByName: names.get(correction.settledByUserId) || null,
        })),
    };
};

export const listBillCorrections = async (query) => {
    getBranchIdOrThrow();
    const input = validateCorrection(validateListBillCorrectionsQuery(query));
    const where = input.status === 'all' ? {} : { status: input.status };
    return ProductionSaleCorrection.findAll({
        where,
        include: [{
            model: ProductionSale,
            as: 'sale',
            attributes: ['id', 'reference', 'productionDate', 'totalAmount', 'paymentStatus'],
            include: [{ model: ProductionSaleItem, as: 'items' }],
        }],
        order: [['createdAt', 'DESC']],
        limit: 100,
    }).then((rows) => rows.map(plain));
};

export const createBillCorrectionRequest = async (saleId, body, actorUserId) => {
    const branchId = getBranchIdOrThrow();
    const input = validateCorrection(validateCreateBillCorrectionInput(body));
    try {
        return await database.sequelize.transaction(async (transaction) => {
            const sale = await findSale(saleId, transaction, true);
            if (sale.paymentStatus !== 'completed') {
                throw error(409, 'Only completed bills can be corrected.', 'BILL_NOT_EDITABLE');
            }
            const pending = await ProductionSaleCorrection.findOne({
                where: { saleId, status: 'pending' },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (pending) throw error(409, 'A correction request is already pending for this bill.', 'REQUEST_ALREADY_PENDING');
            await assertNoPendingPaymentSettlement(saleId, transaction);
            const correction = await ProductionSaleCorrection.create({
                id: uuid(),
                saleId,
                source: 'manager_request',
                status: 'pending',
                reason: input.reason,
                requestedByUserId: actorUserId,
                originalSnapshot: snapshot(sale),
                requestedChanges: input.changes,
            }, { transaction });
            await createAdminNotification({ correction, sale, branchId, transaction });
            return plain(correction);
        });
    } catch (requestError) {
        if (requestError instanceof UniqueConstraintError ||
            requestError.name === 'SequelizeUniqueConstraintError') {
            throw error(409, 'A correction request is already pending for this bill.', 'REQUEST_ALREADY_PENDING');
        }
        throw requestError;
    }
};

export const applyAdminBillCorrection = async (saleId, body, actorUserId) => {
    getBranchIdOrThrow();
    const input = validateCorrection(validateCreateBillCorrectionInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const sale = await findSale(saleId, transaction, true);
        if (sale.paymentStatus !== 'completed') throw error(409, 'Only completed bills can be corrected.', 'BILL_NOT_EDITABLE');
        const pending = await ProductionSaleCorrection.findOne({
            where: { saleId, status: 'pending' },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (pending) throw error(409, 'Review the pending correction request before editing this bill directly.', 'REQUEST_ALREADY_PENDING');
        await assertNoPendingPaymentSettlement(saleId, transaction);
        const originalSnapshot = snapshot(sale);
        const applied = await applyCorrection(sale, input.changes, transaction, actorUserId);
        const correction = await ProductionSaleCorrection.create({
            id: uuid(),
            saleId,
            source: 'admin_direct',
            status: 'approved',
            reason: input.reason,
            requestedByUserId: actorUserId,
            reviewedByUserId: actorUserId,
            originalSnapshot,
            requestedChanges: input.changes,
            appliedChanges: applied.appliedChanges,
            finalSnapshot: snapshot(applied.sale),
            paymentChanges: applied.paymentChanges,
            settlementStatus: applied.paymentChanges.length ? 'pending' : 'not_required',
        }, { transaction });
        return {
            bill: snapshot(applied.sale),
            correction: plain(correction),
        };
    });
};

export const decideBillCorrection = async (correctionId, body, actorUserId) => {
    getBranchIdOrThrow();
    assertId(correctionId, 'correction');
    const input = validateCorrection(validateBillCorrectionDecisionInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const correction = await ProductionSaleCorrection.findByPk(correctionId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!correction) throw error(404, 'Bill correction request not found.', 'CORRECTION_NOT_FOUND');
        if (correction.status !== 'pending') throw error(409, 'This correction request has already been reviewed.', 'REQUEST_ALREADY_REVIEWED');
        if (input.decision === 'decline') {
            await correction.update({
                status: 'declined',
                reviewedByUserId: actorUserId,
                reviewNote: input.note,
            }, { transaction });
            return plain(correction);
        }
        const sale = await findSale(correction.saleId, transaction, true);
        if (sale.paymentStatus !== 'completed') throw error(409, 'Only completed bills can be corrected.', 'BILL_NOT_EDITABLE');
        await assertNoPendingPaymentSettlement(correction.saleId, transaction);
        const changes = input.changes || correction.requestedChanges;
        const applied = await applyCorrection(sale, changes, transaction, actorUserId);
        await correction.update({
            status: 'approved',
            reviewedByUserId: actorUserId,
            reviewNote: input.note,
            appliedChanges: applied.appliedChanges,
            finalSnapshot: snapshot(applied.sale),
            paymentChanges: applied.paymentChanges,
            settlementStatus: applied.paymentChanges.length ? 'pending' : 'not_required',
        }, { transaction });
        return {
            ...plain(correction),
            bill: snapshot(applied.sale),
        };
    });
};

export const settleBillCorrection = async (correctionId, body, actorUserId) => {
    getBranchIdOrThrow();
    assertId(correctionId, 'correction');
    const input = validateCorrection(validateSettleBillCorrectionInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const correction = await ProductionSaleCorrection.findByPk(correctionId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!correction) throw error(404, 'Bill correction not found.', 'CORRECTION_NOT_FOUND');
        if (correction.status !== 'approved' || correction.settlementStatus !== 'pending') {
            throw error(409, 'This bill correction has no pending payment adjustment.', 'SETTLEMENT_NOT_PENDING');
        }
        const cashChange = correction.paymentChanges.find((change) => change.method === 'cash');
        if (cashChange && Number(cashChange.amount) !== 0) {
            const drawer = await CashDrawer.findOne({
                where: { business_date: input.settlementDate, status: 'open' },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!drawer || !drawer.openingConfirmedAt) {
                throw error(409, 'Open and confirm the cash drawer for the settlement date before recording this cash adjustment.', 'CASH_DRAWER_NOT_OPEN');
            }
            const adjustmentCents = signedCents(cashChange.amount);
            if (adjustmentCents < 0n) {
                const transactions = await CashDrawerTransaction.findAll({
                    where: { cashDrawerId: drawer.id },
                    transaction,
                    order: [['createdAt', 'ASC'], ['id', 'ASC']],
                });
                let expectedCash = 0n;
                for (const item of transactions) {
                    const value = cents(item.amount);
                    if (['opening_float', 'customer_cash_received', 'additional_float', 'adjustment_in', 'sale_correction_in'].includes(item.transactionType)) {
                        expectedCash += value;
                    } else if (['change_given', 'approved_withdrawal', 'adjustment_out', 'float_return', 'sales_handover', 'sale_correction_out'].includes(item.transactionType)) {
                        expectedCash -= value;
                    }
                }
                if (expectedCash < -adjustmentCents) {
                    throw error(409, 'The cash drawer does not have enough funds for this refund.', 'INSUFFICIENT_DRAWER_CASH');
                }
            }
            await CashDrawerTransaction.create({
                id: uuid(),
                branchId: drawer.branchId,
                cashDrawerId: drawer.id,
                transactionType: adjustmentCents > 0n ? 'sale_correction_in' : 'sale_correction_out',
                amount: fromCents(adjustmentCents > 0n ? adjustmentCents : -adjustmentCents),
                reference: `BILL-CORRECTION-${correction.id}`,
                relatedSaleId: correction.saleId,
                description: input.note,
                createdByUserId: actorUserId,
            }, { transaction });
        }
        await correction.update({
            settlementStatus: 'settled',
            settledByUserId: actorUserId,
            settledAt: new Date(),
            settlementDate: input.settlementDate,
            settlementNote: input.note,
        }, { transaction });
        return plain(correction);
    });
};
