import { Op, UniqueConstraintError } from 'sequelize';
import database from '../config/database.js';
import {
    Branch,
    CashDrawer,
    CashDrawerAdjustment,
    CashDrawerDenomination,
    CashDrawerHandover,
    CashDrawerTransaction,
    User,
} from '../models/index.js';
import { getBranchId, runWithBranchContext } from '../utils/branchContext.js';
import { toScaledInteger } from '../utils/productionMath.js';
import {
    validateAdditionalFloatInput,
    validateAdjustmentDecisionInput,
    validateCashAdjustmentInput,
    validateCashDrawerCloseInput,
    validateCashDrawerDateQuery,
    validateCashDrawerId,
    validateCashDrawerReportQuery,
    validateHandoverConfirmationInput,
    validateOpenCashDrawerInput,
} from '../validators/cashDrawerValidator.js';

const cents = (value) => toScaledInteger(value ?? 0, 2, 'Cash amount');
const amount = (value) => Number(value) / 100;
export class CashDrawerError extends Error {
    constructor(statusCode, message, code = 'CASH_DRAWER_ERROR') {
        super(message);
        this.name = 'CashDrawerError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const validate = (result) => {
    if (result.error) throw new CashDrawerError(400, result.error, 'VALIDATION_ERROR');
    return result.value;
};

const branchIdOrThrow = () => {
    const branchId = getBranchId();
    if (!branchId) throw new CashDrawerError(409, 'Select a branch before using cash drawer management.', 'BRANCH_REQUIRED');
    return branchId;
};

const assertId = (id) => {
    if (!validateCashDrawerId(id)) throw new CashDrawerError(400, 'A valid cash drawer identifier is required.', 'VALIDATION_ERROR');
};

const lockDrawer = async (id, transaction) => {
    const drawer = await CashDrawer.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!drawer) throw new CashDrawerError(404, 'Cash drawer session not found.', 'NOT_FOUND');
    return drawer;
};

const createLedgerEntry = async (drawer, transactionType, value, userId, options = {}) => {
    const {
        transaction,
        reference = null,
        relatedSaleId = null,
        description = null,
    } = options;
    return CashDrawerTransaction.create({
        branchId: drawer.branchId,
        cashDrawerId: drawer.id,
        transactionType,
        amount: amount(value),
        createdByUserId: userId,
        reference,
        relatedSaleId,
        description,
    }, { transaction });
};

const ledgerTransactions = async (cashDrawerId, transaction) => CashDrawerTransaction.findAll({
    where: { cashDrawerId },
    order: [['createdAt', 'ASC'], ['id', 'ASC']],
    ...(transaction ? { transaction } : {}),
});

const ledgerSummary = (rows) => {
    const totals = new Map();
    for (const row of rows) {
        totals.set(row.transactionType, (totals.get(row.transactionType) || 0n) + cents(row.amount));
    }
    const get = (type) => totals.get(type) || 0n;
    const openingFloat = get('opening_float');
    const customerCashReceived = get('customer_cash_received');
    const changeGiven = get('change_given');
    const additionalFloat = get('additional_float');
    const approvedOutflows = get('approved_withdrawal') + get('adjustment_out');
    const adjustmentsIn = get('adjustment_in');
    const saleCorrectionsIn = get('sale_correction_in');
    const saleCorrectionsOut = get('sale_correction_out');
    const floatReturned = get('float_return');
    const salesHandedOver = get('sales_handover');
    const expectedDrawerCash = openingFloat + customerCashReceived + additionalFloat + adjustmentsIn +
        saleCorrectionsIn - changeGiven - approvedOutflows - saleCorrectionsOut - floatReturned - salesHandedOver;
    return {
        openingFloat: amount(openingFloat),
        customerCashReceived: amount(customerCashReceived),
        changeGiven: amount(changeGiven),
        additionalFloat: amount(additionalFloat),
        approvedOutflows: amount(approvedOutflows),
        adjustmentsIn: amount(adjustmentsIn),
        saleCorrectionsIn: amount(saleCorrectionsIn),
        saleCorrectionsOut: amount(saleCorrectionsOut),
        expectedDrawerCash: amount(expectedDrawerCash),
        floatReturned: amount(floatReturned),
        salesHandedOver: amount(salesHandedOver),
        transactions: rows,
    };
};

const getDrawerSnapshot = async (drawer, transaction) => {
    const [transactions, denominations, handovers, adjustments] = await Promise.all([
        ledgerTransactions(drawer.id, transaction),
        CashDrawerDenomination.findAll({
            where: { cashDrawerId: drawer.id },
            order: [['stage', 'ASC'], ['denomination', 'DESC']],
            ...(transaction ? { transaction } : {}),
        }),
        CashDrawerHandover.findAll({
            where: { cashDrawerId: drawer.id },
            order: [['createdAt', 'ASC']],
            include: [
                { model: User, as: 'sender', attributes: ['id', 'firstName', 'lastName'] },
                { model: User, as: 'receiver', attributes: ['id', 'firstName', 'lastName'] },
            ],
            ...(transaction ? { transaction } : {}),
        }),
        CashDrawerAdjustment.findAll({
            where: { cashDrawerId: drawer.id },
            order: [['createdAt', 'DESC']],
            include: [
                { model: User, as: 'requester', attributes: ['id', 'firstName', 'lastName'] },
                { model: User, as: 'reviewer', attributes: ['id', 'firstName', 'lastName'] },
            ],
            ...(transaction ? { transaction } : {}),
        }),
    ]);
    const summary = ledgerSummary(transactions);
    const actualCash = drawer.actual_cash === null ? null : Number(drawer.actual_cash);
    const expectedAtClose = drawer.expected_cash === null
        ? summary.expectedDrawerCash
        : Number(drawer.expected_cash);
    const discrepancy = actualCash === null ? null : Math.round((actualCash - expectedAtClose) * 100) / 100;
    const personName = (person) => person
        ? { id: person.id, name: [person.firstName, person.lastName].filter(Boolean).join(' ') }
        : null;
    return {
        ...drawer.toJSON(),
        summary: {
            ...summary,
            expectedAtClose,
            actualDrawerCash: actualCash,
            cashDifference: discrepancy,
            shortage: discrepancy !== null && discrepancy < 0 ? Math.abs(discrepancy) : 0,
            excess: discrepancy !== null && discrepancy > 0 ? discrepancy : 0,
        },
        denominations,
        handovers: handovers.map((handover) => ({
            ...handover.toJSON(),
            sender: personName(handover.sender),
            receiver: personName(handover.receiver),
        })),
        adjustments: adjustments.map((adjustment) => ({
            ...adjustment.toJSON(),
            requester: personName(adjustment.requester),
            reviewer: personName(adjustment.reviewer),
        })),
    };
};

const validateReceiver = async (receiverUserId, branchId, transaction) => {
    const receiver = await User.findByPk(receiverUserId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!receiver || !receiver.isActive || (receiver.status && receiver.status !== 'active')) {
        throw new CashDrawerError(400, 'Select an active cash receiver.', 'INVALID_RECEIVER');
    }
    if (receiver.role !== 'admin' && receiver.branchId !== branchId) {
        throw new CashDrawerError(403, 'The receiver is not assigned to this branch.', 'RECEIVER_BRANCH_MISMATCH');
    }
    return receiver;
};

const createHandover = async (drawer, {
    type,
    value,
    senderUserId,
    receiverUserId,
    notes,
}, transaction) => {
    if (senderUserId === receiverUserId) {
        throw new CashDrawerError(400, 'The sender and receiver must be different users.', 'INVALID_HANDOVER_PARTIES');
    }
    await validateReceiver(receiverUserId, drawer.branchId, transaction);
    return CashDrawerHandover.create({
        branchId: drawer.branchId,
        cashDrawerId: drawer.id,
        handoverType: type,
        amount: amount(value),
        senderUserId,
        receiverUserId,
        notes,
    }, { transaction });
};

export const getCashDrawerRecipients = async () => {
    const branchId = branchIdOrThrow();
    return User.findAll({
        where: {
            isActive: true,
            [Op.or]: [{ branchId }, { role: 'admin' }],
        },
        attributes: ['id', 'firstName', 'lastName', 'role'],
        order: [['firstName', 'ASC'], ['lastName', 'ASC']],
    }).then((users) => users.map((person) => ({
        id: person.id,
        name: [person.firstName, person.lastName].filter(Boolean).join(' '),
        role: person.role,
    })));
};

export const getCashDrawerSession = async (query) => {
    branchIdOrThrow();
    const { businessDate } = validate(validateCashDrawerDateQuery(query));
    const drawer = await CashDrawer.findOne({ where: { business_date: businessDate } });
    return drawer ? getDrawerSnapshot(drawer) : { businessDate, session: null };
};

export const openCashDrawer = async (body, actorUserId) => {
    const branchId = branchIdOrThrow();
    const input = validate(validateOpenCashDrawerInput(body));
    if (input.receiverUserId === actorUserId) {
        throw new CashDrawerError(400, 'The cash issuer cannot confirm receipt of their own float.', 'INVALID_HANDOVER_PARTIES');
    }
    try {
        const drawer = await database.sequelize.transaction(async (transaction) => {
            const existing = await CashDrawer.findOne({
                where: { business_date: input.businessDate },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (existing) throw new CashDrawerError(409, 'A cash session already exists for this branch and business date.', 'SESSION_ALREADY_EXISTS');
            await validateReceiver(input.receiverUserId, branchId, transaction);
            const session = await CashDrawer.create({
                business_date: input.businessDate,
                branchId,
                cashier_id: actorUserId,
                issuedByUserId: actorUserId,
                receivedByUserId: input.receiverUserId,
                opening_balance: input.openingAmount,
                status: 'opening_pending',
                openingConfirmedAt: null,
            }, { transaction });
            await CashDrawerDenomination.bulkCreate(input.denominations.map((row) => ({
                branchId,
                cashDrawerId: session.id,
                stage: 'opening',
                ...row,
            })), { transaction });
            await createHandover(session, {
                type: 'opening_float',
                value: cents(input.openingAmount),
                senderUserId: actorUserId,
                receiverUserId: input.receiverUserId,
                notes: input.notes,
            }, transaction);
            return session;
        });
        return getDrawerSnapshot(drawer);
    } catch (error) {
        if (error instanceof UniqueConstraintError || error.name === 'SequelizeUniqueConstraintError') {
            throw new CashDrawerError(409, 'A cash session already exists for this branch and business date.', 'SESSION_ALREADY_EXISTS');
        }
        throw error;
    }
};

export const confirmCashDrawerHandover = async (handoverId, body, actorUserId) => {
    branchIdOrThrow();
    assertId(handoverId);
    validate(validateHandoverConfirmationInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const handover = await CashDrawerHandover.findByPk(handoverId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!handover) throw new CashDrawerError(404, 'Cash handover not found.', 'NOT_FOUND');
        if (handover.receiverUserId !== actorUserId) {
            throw new CashDrawerError(403, 'Only the designated receiver can confirm this handover.', 'HANDOVER_RECEIVER_REQUIRED');
        }
        if (handover.status !== 'pending') {
            throw new CashDrawerError(409, 'This cash handover has already been confirmed.', 'HANDOVER_ALREADY_CONFIRMED');
        }
        const drawer = await lockDrawer(handover.cashDrawerId, transaction);
        if (handover.handoverType === 'opening_float' && drawer.status !== 'opening_pending') {
            throw new CashDrawerError(409, 'This opening float is no longer awaiting confirmation.', 'SESSION_STATE_INVALID');
        }
        if (handover.handoverType === 'additional_float' && drawer.status !== 'open') {
            throw new CashDrawerError(409, 'Additional cash can only be received by an open drawer.', 'SESSION_NOT_OPEN');
        }
        if (['float_return', 'sales_handover'].includes(handover.handoverType) &&
            drawer.status !== 'closing_submitted') {
            throw new CashDrawerError(409, 'This closing handover is no longer awaiting confirmation.', 'SESSION_STATE_INVALID');
        }
        await handover.update({ status: 'confirmed', confirmedAt: new Date() }, { transaction });
        const transactionTypes = {
            opening_float: 'opening_float',
            additional_float: 'additional_float',
            float_return: 'float_return',
            sales_handover: 'sales_handover',
        };
        await createLedgerEntry(drawer, transactionTypes[handover.handoverType], cents(handover.amount), actorUserId, {
            reference: handover.id,
            description: `${handover.handoverType.replaceAll('_', ' ')} confirmed by receiver`,
            transaction,
        });
        if (handover.handoverType === 'opening_float') {
            await drawer.update({ status: 'open', openingConfirmedAt: new Date() }, { transaction });
        } else if (['float_return', 'sales_handover'].includes(handover.handoverType)) {
            const pending = await CashDrawerHandover.count({
                where: { cashDrawerId: drawer.id, handoverType: ['float_return', 'sales_handover'], status: 'pending' },
                transaction,
            });
            if (pending === 0) await drawer.update({ status: 'closed', closed_at: new Date() }, { transaction });
        }
        return getDrawerSnapshot(drawer, transaction);
    });
};

export const issueAdditionalFloat = async (body, actorUserId) => {
    branchIdOrThrow();
    const input = validate(validateAdditionalFloatInput(body));
    const handover = await database.sequelize.transaction(async (transaction) => {
        const drawer = await CashDrawer.findOne({
            where: { business_date: input.businessDate, status: 'open' },
            transaction,
            lock: transaction.LOCK.UPDATE,
            order: [['business_date', 'DESC']],
        });
        if (!drawer || drawer.status !== 'open') {
            throw new CashDrawerError(409, 'An open cash drawer is required before issuing additional float.', 'SESSION_NOT_OPEN');
        }
        return createHandover(drawer, {
            type: 'additional_float',
            value: cents(input.amount),
            senderUserId: actorUserId,
            receiverUserId: input.receiverUserId,
            notes: input.notes,
        }, transaction);
    });
    return handover;
};

export const requestCashDrawerAdjustment = async (cashDrawerId, body, actorUserId) => {
    branchIdOrThrow();
    assertId(cashDrawerId);
    const input = validate(validateCashAdjustmentInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const drawer = await lockDrawer(cashDrawerId, transaction);
        if (drawer.status !== 'open') throw new CashDrawerError(409, 'Adjustments can only be requested while the cash drawer is open.', 'SESSION_NOT_OPEN');
        return CashDrawerAdjustment.create({
            branchId: drawer.branchId,
            cashDrawerId: drawer.id,
            direction: input.direction,
            amount: input.amount,
            reason: input.reason,
            requestedByUserId: actorUserId,
            status: 'pending',
        }, { transaction });
    });
};

export const decideCashDrawerAdjustment = async (adjustmentId, body, actorUserId) => {
    branchIdOrThrow();
    assertId(adjustmentId);
    const { decision } = validate(validateAdjustmentDecisionInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const adjustment = await CashDrawerAdjustment.findByPk(adjustmentId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!adjustment) throw new CashDrawerError(404, 'Cash adjustment not found.', 'NOT_FOUND');
        if (adjustment.status !== 'pending') throw new CashDrawerError(409, 'This cash adjustment was already reviewed.', 'ADJUSTMENT_ALREADY_REVIEWED');
        if (adjustment.requestedByUserId === actorUserId) {
            throw new CashDrawerError(403, 'The requester cannot approve or reject their own adjustment.', 'SELF_REVIEW_FORBIDDEN');
        }
        const drawer = await lockDrawer(adjustment.cashDrawerId, transaction);
        if (drawer.status !== 'open') throw new CashDrawerError(409, 'This cash drawer is no longer open.', 'SESSION_NOT_OPEN');
        const status = decision === 'approve' ? 'approved' : 'rejected';
        await adjustment.update({ status, reviewedByUserId: actorUserId, reviewedAt: new Date() }, { transaction });
        if (decision === 'approve') {
            await createLedgerEntry(
                drawer,
                adjustment.direction === 'in' ? 'adjustment_in' : 'approved_withdrawal',
                cents(adjustment.amount),
                actorUserId,
                { reference: adjustment.id, description: adjustment.reason, transaction },
            );
        }
        return adjustment;
    });
};

export const closeCashDrawer = async (cashDrawerId, body, actorUserId) => {
    branchIdOrThrow();
    assertId(cashDrawerId);
    const input = validate(validateCashDrawerCloseInput(body));
    return database.sequelize.transaction(async (transaction) => {
        const drawer = await lockDrawer(cashDrawerId, transaction);
        if (drawer.status !== 'open') throw new CashDrawerError(409, 'This cash drawer is not open or has already been submitted for closing.', 'SESSION_NOT_OPEN');
        const pendingAdjustments = await CashDrawerAdjustment.count({
            where: { cashDrawerId: drawer.id, status: 'pending' },
            transaction,
        });
        if (pendingAdjustments > 0) {
            throw new CashDrawerError(409, 'Review pending cash adjustments before closing this drawer.', 'PENDING_ADJUSTMENTS');
        }
        const pendingHandovers = await CashDrawerHandover.count({
            where: { cashDrawerId: drawer.id, status: 'pending' },
            transaction,
        });
        if (pendingHandovers > 0) {
            throw new CashDrawerError(409, 'Confirm all cash issues before submitting the closing count.', 'PENDING_HANDOVERS');
        }
        const transactions = await ledgerTransactions(drawer.id, transaction);
        const expected = cents(ledgerSummary(transactions).expectedDrawerCash);
        const requiredFloatReturn = Math.min(Number(drawer.opening_balance), input.actualCash);
        if (input.floatReturnAmount !== requiredFloatReturn) {
            throw new CashDrawerError(
                400,
                `Return the full opening float of ${requiredFloatReturn.toFixed(2)} before handing over sales cash.`,
                'FLOAT_RETURN_MISMATCH',
            );
        }
        await CashDrawerDenomination.bulkCreate(input.denominations.map((row) => ({
            branchId: drawer.branchId,
            cashDrawerId: drawer.id,
            stage: 'closing',
            ...row,
        })), { transaction });
        await drawer.update({
            actual_cash: input.actualCash,
            expected_cash: amount(expected),
            variance: amount(cents(input.actualCash) - expected),
            cash_taken: input.salesHandoverAmount,
            closingSubmittedByUserId: actorUserId,
            closingNotes: input.notes,
            status: 'closing_submitted',
        }, { transaction });
        if (input.floatReturnAmount > 0) {
            await createHandover(drawer, {
                type: 'float_return',
                value: cents(input.floatReturnAmount),
                senderUserId: actorUserId,
                receiverUserId: input.floatReceiverUserId,
                notes: input.notes,
            }, transaction);
        }
        if (input.salesHandoverAmount > 0) {
            await createHandover(drawer, {
                type: 'sales_handover',
                value: cents(input.salesHandoverAmount),
                senderUserId: actorUserId,
                receiverUserId: input.salesReceiverUserId,
                notes: input.notes,
            }, transaction);
        }
        if (input.floatReturnAmount === 0 && input.salesHandoverAmount === 0) {
            await drawer.update({ status: 'closed', closed_at: new Date() }, { transaction });
        }
        return getDrawerSnapshot(drawer, transaction);
    });
};

export const verifyCashDrawer = async (cashDrawerId, actorUserId) => {
    branchIdOrThrow();
    assertId(cashDrawerId);
    return database.sequelize.transaction(async (transaction) => {
        const drawer = await lockDrawer(cashDrawerId, transaction);
        if (drawer.status !== 'closed') throw new CashDrawerError(409, 'All closing handovers must be confirmed before Admin verification.', 'HANDOVERS_PENDING');
        await drawer.update({
            status: 'verified',
            verifiedByUserId: actorUserId,
            verifiedAt: new Date(),
        }, { transaction });
        return getDrawerSnapshot(drawer, transaction);
    });
};

const getBranchReport = async (branchId, from, to) => runWithBranchContext(branchId, async () => {
    const sessions = await CashDrawer.findAll({
        where: { business_date: { [Op.between]: [from, to] } },
        order: [['business_date', 'DESC']],
    });
    const snapshots = await Promise.all(sessions.map((session) => getDrawerSnapshot(session)));
    return snapshots;
});

export const getCashDrawerReport = async (query, actorRole) => {
    const selectedBranchId = branchIdOrThrow();
    const input = validate(validateCashDrawerReportQuery(query));
    if (input.allBranches && actorRole !== 'admin') {
        throw new CashDrawerError(403, 'Only Admin can view a consolidated all-branch cash report.', 'ADMIN_REQUIRED');
    }
    const branchIds = input.allBranches
        ? (await Branch.findAll({ attributes: ['id', 'name'], order: [['name', 'ASC']] }))
            .filter((branch) => !input.branchId || branch.id === input.branchId)
        : [await Branch.findByPk(selectedBranchId, { attributes: ['id', 'name'] })]
            .filter(Boolean);
    const reportBranches = await Promise.all(branchIds.map(async (branch) => ({
        id: branch.id,
        name: branch.name,
        sessions: await getBranchReport(branch.id, input.from, input.to),
    })));
    const sessions = reportBranches.flatMap((branch) =>
        branch.sessions.map((session) => ({ ...session, branch: { id: branch.id, name: branch.name } })),
    );
    const totals = sessions.reduce((result, session) => {
        const summary = session.summary;
        result.openingFloat += summary.openingFloat;
        result.customerCashReceived += summary.customerCashReceived;
        result.changeGiven += summary.changeGiven;
        result.additionalFloat += summary.additionalFloat;
        result.approvedOutflows += summary.approvedOutflows;
        result.expectedDrawerCash += summary.expectedAtClose;
        result.actualDrawerCash += summary.actualDrawerCash ?? 0;
        result.shortage += summary.shortage;
        result.excess += summary.excess;
        result.sessionCount += 1;
        return result;
    }, {
        openingFloat: 0,
        customerCashReceived: 0,
        changeGiven: 0,
        additionalFloat: 0,
        approvedOutflows: 0,
        expectedDrawerCash: 0,
        actualDrawerCash: 0,
        shortage: 0,
        excess: 0,
        sessionCount: 0,
    });
    return { period: { from: input.from, to: input.to }, totals, sessions };
};

export const recordPosCashTender = async ({
    productionDate,
    saleId,
    cashierId,
    cashTenderCents,
    cashReceivedCents,
    changeCents,
    transaction,
}) => {
    if (cashTenderCents <= 0n) return;
    const drawer = await CashDrawer.findOne({
        where: { business_date: productionDate },
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (!drawer || drawer.status !== 'open' || !drawer.openingConfirmedAt) {
        throw new CashDrawerError(
            409,
            'Open and confirm the branch cash drawer before completing a cash POS payment.',
            'CASH_DRAWER_NOT_OPEN',
        );
    }
    if (changeCents > 0n) {
        const currentLedger = ledgerSummary(await ledgerTransactions(drawer.id, transaction));
        if (cents(currentLedger.expectedDrawerCash) + cashReceivedCents < changeCents) {
            throw new CashDrawerError(409, 'The cash drawer does not have enough cash to give the requested change.', 'INSUFFICIENT_DRAWER_CHANGE');
        }
    }
    if (cashReceivedCents > 0n) {
        await createLedgerEntry(drawer, 'customer_cash_received', cashReceivedCents, cashierId, {
            relatedSaleId: saleId,
            reference: saleId,
            description: 'Cash received for POS bill',
            transaction,
        });
    }
    if (changeCents > 0n) {
        await createLedgerEntry(drawer, 'change_given', changeCents, cashierId, {
            relatedSaleId: saleId,
            reference: saleId,
            description: 'Change returned for POS bill',
            transaction,
        });
    }
};