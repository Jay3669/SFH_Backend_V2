import { Op, UniqueConstraintError } from 'sequelize';
import database from '../config/database.js';
import Branch from '../models/branch.model.js';
import BranchDailyExpenseSetting from '../models/branchDailyExpenseSetting.model.js';
import {
    BranchInvestmentCollection,
    BranchInvestmentSetting,
} from '../models/branchInvestment.model.js';
import {
    OperatingExpense,
    ProductionDay,
    ProductionRecord,
    ProductionSale,
    ProductionSaleItem,
    User,
} from '../models/index.js';
import { getBranchId } from '../utils/branchContext.js';
import {
    validateBranchInvestmentCollectionInput,
    validateBranchInvestmentReportQuery,
    validateBranchInvestmentSettingsInput,
} from '../validators/branchInvestmentValidator.js';
import { toScaledInteger } from '../utils/productionMath.js';

const MAX_AMOUNT_CENTS = 99_999_999_999_999n;

export class BranchInvestmentError extends Error {
    constructor(statusCode, message, code = 'BRANCH_INVESTMENT_ERROR') {
        super(message);
        this.name = 'BranchInvestmentError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const validate = (result) => {
    if (result.error) throw new BranchInvestmentError(400, result.error, 'VALIDATION_ERROR');
    return result.value;
};

const toCents = (value) => toScaledInteger(value === null || value === undefined ? '0' : value, 2);
const fromCents = (value) => Number(value) / 100;
const getBranchIdOrThrow = () => {
    const branchId = getBranchId();
    if (!branchId) {
        throw new BranchInvestmentError(409, 'Select a branch before accessing investment settings.', 'BRANCH_REQUIRED');
    }
    return branchId;
};

const lockCurrentBranch = async (branchId, transaction) => {
    const branch = await Branch.findByPk(branchId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    if (!branch) throw new BranchInvestmentError(404, 'The selected branch was not found.', 'NOT_FOUND');
};

const getTotalCollectedCents = async (options = {}) => {
    const rows = await BranchInvestmentCollection.findAll({
        attributes: ['collectedAmount'],
        ...options,
    });
    return rows.reduce((total, row) => total + toCents(row.collectedAmount), 0n);
};

const settingSummary = async (setting, options = {}) => {
    const investmentCents = toCents(setting?.investmentAmount);
    const totalCollectedCents = await getTotalCollectedCents(options);
    return {
        investmentAmount: fromCents(investmentCents),
        collectionPercentage: Number(setting?.collectionPercentage || 0),
        totalCollected: fromCents(totalCollectedCents),
        pendingAmount: fromCents(investmentCents > totalCollectedCents
            ? investmentCents - totalCollectedCents
            : 0n),
        updatedAt: setting?.updatedAt ? new Date(setting.updatedAt).toISOString() : null,
    };
};

const getDailyNetProfitCents = async (productionDate, transaction) => {
    const transactionOptions = transaction
        ? { transaction, lock: transaction.LOCK.UPDATE }
        : {};
    const [productionRecords, soldItems, approvedExpenses, dailyExpenseSetting] = await Promise.all([
        ProductionRecord.findAll({
            where: { productionDate, status: 'confirmed' },
            attributes: ['totalProductionCost'],
            ...transactionOptions,
        }),
        ProductionSaleItem.findAll({
            attributes: ['totalPrice'],
            include: [{
                model: ProductionSale,
                as: 'sale',
                attributes: [],
                where: { productionDate, paymentStatus: 'completed' },
                required: true,
            }],
            raw: true,
            ...transactionOptions,
        }),
        OperatingExpense.findAll({
            where: { expenseDate: productionDate, approvalStatus: 'approved' },
            attributes: ['amount'],
            ...transactionOptions,
        }),
        BranchDailyExpenseSetting.findOne({
            where: { effectiveFrom: { [Op.lte]: productionDate } },
            order: [['effectiveFrom', 'DESC']],
            attributes: ['dailyRent', 'dailyElectricityBill', 'dailyMaintenance'],
            ...transactionOptions,
        }),
    ]);

    const productionCostCents = productionRecords.reduce(
        (total, record) => total + toCents(record.totalProductionCost),
        0n,
    );
    const salesRevenueCents = soldItems.reduce(
        (total, item) => total + toCents(item.totalPrice),
        0n,
    );
    const expensesCents = approvedExpenses.reduce(
        (total, expense) => total + toCents(expense.amount),
        0n,
    );
    const hasActivity = productionRecords.length > 0 || soldItems.length > 0 || approvedExpenses.length > 0;
    const recurringExpensesCents = hasActivity
        ? [
            dailyExpenseSetting?.dailyRent,
            dailyExpenseSetting?.dailyElectricityBill,
            dailyExpenseSetting?.dailyMaintenance,
        ].reduce((total, amount) => total + toCents(amount), 0n)
        : 0n;
    return salesRevenueCents - productionCostCents - expensesCents - recurringExpensesCents;
};

const getEstimatedCollectionCents = (netProfitCents, percentage) => {
    const positiveProfitCents = netProfitCents > 0n ? netProfitCents : 0n;
    const percentageBasisPoints = BigInt(Math.round(Number(percentage) * 100));
    const result = (positiveProfitCents * percentageBasisPoints + 5_000n) / 10_000n;
    if (result > MAX_AMOUNT_CENTS) {
        throw new BranchInvestmentError(409, 'Calculated investment recovery exceeds the supported amount.', 'AMOUNT_EXCEEDED');
    }
    return result;
};

export const getBranchInvestmentSettings = async () => {
    getBranchIdOrThrow();
    const setting = await BranchInvestmentSetting.findOne();
    return settingSummary(setting);
};

export const updateBranchInvestmentSettings = async (body, actorUserId) => {
    const branchId = getBranchIdOrThrow();
    const value = validate(validateBranchInvestmentSettingsInput(body));
    return database.sequelize.transaction(async (transaction) => {
        await lockCurrentBranch(branchId, transaction);
        const [setting] = await BranchInvestmentSetting.findOrCreate({
            where: { branchId },
            defaults: { branchId, ...value, updatedBy: actorUserId },
            transaction,
        });
        const totalCollectedCents = await getTotalCollectedCents({ transaction });
        if (toCents(value.investmentAmount) < totalCollectedCents) {
            throw new BranchInvestmentError(
                409,
                'Investment amount cannot be lower than the amount already collected.',
                'INVESTMENT_BELOW_COLLECTED',
            );
        }
        await setting.update({ ...value, updatedBy: actorUserId }, { transaction });
        return settingSummary(setting, { transaction });
    });
};

export const getBranchInvestmentReport = async (query) => {
    getBranchIdOrThrow();
    const { productionDate, page, limit } = validate(validateBranchInvestmentReportQuery(query));
    const setting = await BranchInvestmentSetting.findOne();
    const settingValues = await settingSummary(setting);
    const [day, existingCollection, netProfitCents, historyResult] = await Promise.all([
        ProductionDay.findOne({ where: { productionDate } }),
        BranchInvestmentCollection.findOne({ where: { productionDate } }),
        getDailyNetProfitCents(productionDate),
        BranchInvestmentCollection.findAndCountAll({
            include: [{ model: User, as: 'actor', attributes: ['id', 'firstName', 'lastName'] }],
            limit,
            offset: (page - 1) * limit,
            order: [['productionDate', 'DESC'], ['createdAt', 'DESC']],
        }),
    ]);
    const netProfit = fromCents(netProfitCents);
    const estimatedCollectionCents = getEstimatedCollectionCents(
        netProfitCents,
        settingValues.collectionPercentage,
    );
    const pendingCents = toCents(settingValues.pendingAmount);
    const cappedCollectionCents = estimatedCollectionCents < pendingCents
        ? estimatedCollectionCents
        : pendingCents;
    const canCollect = Boolean(
        day?.isClosed &&
        !existingCollection &&
        pendingCents > 0n &&
        cappedCollectionCents > 0n,
    );
    let unavailableReason = null;
    if (!settingValues.investmentAmount) unavailableReason = 'Set the branch investment amount in Settings first.';
    else if (existingCollection) unavailableReason = 'Investment recovery has already been confirmed for this date.';
    else if (!day?.isClosed) unavailableReason = 'Close this branch production day before confirming recovery.';
    else if (pendingCents <= 0n) unavailableReason = 'The full branch investment has already been recovered.';
    else if (settingValues.collectionPercentage <= 0) unavailableReason = 'Set the recovery percentage above 0 in Settings.';
    else if (netProfitCents <= 0n) unavailableReason = 'There is no positive net profit available for recovery on this date.';
    else if (cappedCollectionCents <= 0n) unavailableReason = 'There is no positive net profit available for recovery on this date.';

    return {
        summary: settingValues,
        selectedDay: {
            productionDate,
            isClosed: Boolean(day?.isClosed),
            netProfit,
            estimatedCollection: fromCents(cappedCollectionCents),
            canCollect,
            unavailableReason,
            collection: existingCollection,
        },
        history: historyResult.rows.map((row) => {
            const collection = typeof row.toJSON === 'function' ? row.toJSON() : row;
            return {
                ...collection,
                actor: collection.actor
                    ? {
                        ...collection.actor,
                        name: [collection.actor.firstName, collection.actor.lastName]
                            .filter(Boolean)
                            .join(' '),
                    }
                    : null,
            };
        }),
        pagination: {
            page,
            limit,
            total: historyResult.count,
            totalPages: Math.ceil(historyResult.count / limit),
        },
    };
};

export const confirmBranchInvestmentCollection = async (body, actorUserId) => {
    const branchId = getBranchIdOrThrow();
    const { productionDate } = validate(validateBranchInvestmentCollectionInput(body));
    try {
        return await database.sequelize.transaction(async (transaction) => {
            await lockCurrentBranch(branchId, transaction);
            const day = await ProductionDay.findOne({
                where: { productionDate },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!day?.isClosed) {
                throw new BranchInvestmentError(
                    409,
                    'Close this branch production day before confirming investment recovery.',
                    'PRODUCTION_DAY_NOT_CLOSED',
                );
            }
            const existing = await BranchInvestmentCollection.findOne({
                where: { productionDate },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (existing) {
                throw new BranchInvestmentError(
                    409,
                    'Investment recovery has already been confirmed for this date.',
                    'COLLECTION_ALREADY_CONFIRMED',
                );
            }

            const setting = await BranchInvestmentSetting.findOne({
                transaction,
                lock: transaction.LOCK.UPDATE,
            });
            if (!setting || toCents(setting.investmentAmount) <= 0n) {
                throw new BranchInvestmentError(
                    409,
                    'Set a positive branch investment amount before confirming recovery.',
                    'INVESTMENT_NOT_CONFIGURED',
                );
            }
            const investmentCents = toCents(setting.investmentAmount);
            const totalCollectedCents = await getTotalCollectedCents({ transaction });
            const pendingBeforeCents = investmentCents - totalCollectedCents;
            if (pendingBeforeCents <= 0n) {
                throw new BranchInvestmentError(
                    409,
                    'The full branch investment has already been recovered.',
                    'INVESTMENT_RECOVERED',
                );
            }

            const netProfitCents = await getDailyNetProfitCents(productionDate, transaction);
            const calculatedCents = getEstimatedCollectionCents(
                netProfitCents,
                setting.collectionPercentage,
            );
            if (calculatedCents <= 0n) {
                throw new BranchInvestmentError(
                    409,
                    'There is no positive net profit available for recovery on this date.',
                    'NO_COLLECTABLE_PROFIT',
                );
            }
            const collectedCents = calculatedCents < pendingBeforeCents
                ? calculatedCents
                : pendingBeforeCents;
            const pendingAfterCents = pendingBeforeCents - collectedCents;
            return BranchInvestmentCollection.create({
                branchId,
                productionDate,
                netProfit: fromCents(netProfitCents),
                collectionPercentage: Number(setting.collectionPercentage),
                calculatedAmount: fromCents(calculatedCents),
                collectedAmount: fromCents(collectedCents),
                pendingBefore: fromCents(pendingBeforeCents),
                pendingAfter: fromCents(pendingAfterCents),
                actorUserId,
            }, { transaction });
        });
    } catch (error) {
        if (error instanceof UniqueConstraintError) {
            throw new BranchInvestmentError(
                409,
                'Investment recovery has already been confirmed for this date.',
                'COLLECTION_ALREADY_CONFIRMED',
            );
        }
        throw error;
    }
};
