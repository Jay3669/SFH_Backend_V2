const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const MAX_INVESTMENT_AMOUNT = 999_999_999_999.99;

const dateOnly = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    if (Number(value.slice(0, 4)) < 1) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const decimal = (value, max, field) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
        return { error: `${field} must be a number from 0 to ${max}.` };
    }
    const rounded = Math.round(value * 100) / 100;
    if (Math.abs(value - rounded) > Number.EPSILON * Math.max(1, Math.abs(value)) * 8) {
        return { error: `${field} must have at most 2 decimal places.` };
    }
    return { value: rounded };
};

export const validateBranchInvestmentSettingsInput = (body) => {
    if (!isObject(body)) return { error: 'A JSON object is required.' };
    const unknownField = Object.keys(body).find(
        (field) => !['investmentAmount', 'collectionPercentage'].includes(field),
    );
    if (unknownField) return { error: `Unsupported branch investment setting: ${unknownField}.` };

    const investmentAmount = decimal(body.investmentAmount, MAX_INVESTMENT_AMOUNT, 'investmentAmount');
    if (investmentAmount.error) return investmentAmount;
    const collectionPercentage = decimal(body.collectionPercentage, 100, 'collectionPercentage');
    if (collectionPercentage.error) return collectionPercentage;
    return {
        value: {
            investmentAmount: investmentAmount.value,
            collectionPercentage: collectionPercentage.value,
        },
    };
};

export const validateBranchInvestmentDate = (value) => dateOnly(value);

export const validateBranchInvestmentReportQuery = (query) => {
    if (!dateOnly(query.productionDate)) {
        return { error: 'productionDate must be a valid YYYY-MM-DD date.' };
    }
    const page = query.page === undefined ? 1 : Number(query.page);
    const limit = query.limit === undefined ? 20 : Number(query.limit);
    if (!Number.isInteger(page) || page < 1 ||
        !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return { error: 'Page must be positive and limit must be from 1 to 100.' };
    }
    return { value: { productionDate: query.productionDate, page, limit } };
};

export const validateBranchInvestmentCollectionInput = (body) => {
    if (!isObject(body) || Object.keys(body).some((field) => field !== 'productionDate')) {
        return { error: 'Provide only the productionDate for the investment collection.' };
    }
    if (!dateOnly(body.productionDate)) {
        return { error: 'productionDate must be a valid YYYY-MM-DD date.' };
    }
    return { value: { productionDate: body.productionDate } };
};
