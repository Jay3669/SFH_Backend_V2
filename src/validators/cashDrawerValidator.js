const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const MAX_AMOUNT = 999_999_999_999.99;
const DENOMINATIONS = new Set([500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5]);
const dateOnly = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const uuid = (value) => typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const amount = (value, label, allowZero = false) => {
    if (typeof value !== 'number' || !Number.isFinite(value) ||
        value < (allowZero ? 0 : 0.01) || value > MAX_AMOUNT ||
        Math.abs(value * 100 - Math.round(value * 100)) > Number.EPSILON * Math.max(1, Math.abs(value * 100)) * 8) {
        return { error: `${label} must be a ${allowZero ? 'non-negative' : 'positive'} amount with at most 2 decimal places.` };
    }
    return { value: Math.round(value * 100) / 100 };
};
const string = (value, label, max) => {
    if (value !== undefined && value !== null &&
        (typeof value !== 'string' || value.trim().length > max)) {
        return { error: `${label} must be at most ${max} characters.` };
    }
    return { value: typeof value === 'string' ? value.trim() || null : null };
};
const denominations = (value) => {
    if (!Array.isArray(value) || value.length < 1 || value.length > 10) {
        return { error: 'Provide denomination counts for opening or closing cash.' };
    }
    const seen = new Set();
    const rows = [];
    for (const row of value) {
        if (!isObject(row) || Object.keys(row).some((field) => !['denomination', 'quantity'].includes(field)) ||
            !DENOMINATIONS.has(row.denomination) || !Number.isInteger(row.quantity) ||
            row.quantity < 0 || row.quantity > 1_000_000 || seen.has(row.denomination)) {
            return { error: 'Each denomination must be supported, unique, and have a non-negative whole-number quantity.' };
        }
        seen.add(row.denomination);
        rows.push({ denomination: row.denomination, quantity: row.quantity });
    }
    const total = Math.round(rows.reduce((sum, row) => sum + row.denomination * row.quantity, 0) * 100) / 100;
    return { value: rows, total };
};
const validateBase = (body, allowed, label) => {
    if (!isObject(body)) return { error: 'A JSON object is required.' };
    const unknown = Object.keys(body).find((field) => !allowed.includes(field));
    return unknown ? { error: `Unsupported ${label} field: ${unknown}.` } : null;
};
const parseId = (body, field, label) => {
    if (!uuid(body[field])) return { error: `Select a valid ${label}.` };
    return { value: body[field] };
};

export const validateOpenCashDrawerInput = (body) => {
    const invalid = validateBase(
        body,
        ['businessDate', 'openingAmount', 'receiverUserId', 'denominations', 'notes'],
        'cash drawer opening',
    );
    if (invalid) return invalid;
    if (!dateOnly(body.businessDate)) return { error: 'businessDate must be a valid YYYY-MM-DD date.' };
    const openingAmount = amount(body.openingAmount, 'openingAmount');
    if (openingAmount.error) return openingAmount;
    const receiver = parseId(body, 'receiverUserId', 'cash receiver');
    if (receiver.error) return receiver;
    const rows = denominations(body.denominations);
    if (rows.error) return rows;
    if (rows.total !== openingAmount.value) return { error: 'Opening denominations must add up to the opening amount.' };
    const notes = string(body.notes, 'notes', 500);
    if (notes.error) return notes;
    return { value: { businessDate: body.businessDate, openingAmount: openingAmount.value, receiverUserId: receiver.value, denominations: rows.value, notes: notes.value } };
};

export const validateCashDrawerDateQuery = (query) => {
    if (!dateOnly(query.businessDate)) return { error: 'businessDate must be a valid YYYY-MM-DD date.' };
    return { value: { businessDate: query.businessDate } };
};

export const validateCashDrawerId = (value) => uuid(value);

export const validateAdditionalFloatInput = (body) => {
    const invalid = validateBase(body, ['businessDate', 'amount', 'receiverUserId', 'notes'], 'additional float');
    if (invalid) return invalid;
    if (!dateOnly(body.businessDate)) return { error: 'businessDate must be a valid YYYY-MM-DD date.' };
    const parsedAmount = amount(body.amount, 'amount');
    if (parsedAmount.error) return parsedAmount;
    const receiver = parseId(body, 'receiverUserId', 'cash receiver');
    if (receiver.error) return receiver;
    const notes = string(body.notes, 'notes', 500);
    if (notes.error) return notes;
    return { value: { businessDate: body.businessDate, amount: parsedAmount.value, receiverUserId: receiver.value, notes: notes.value } };
};

export const validateCashAdjustmentInput = (body) => {
    const invalid = validateBase(body, ['direction', 'amount', 'reason'], 'cash adjustment');
    if (invalid) return invalid;
    if (!['in', 'out'].includes(body.direction)) return { error: 'direction must be in or out.' };
    const parsedAmount = amount(body.amount, 'amount');
    if (parsedAmount.error) return parsedAmount;
    const reason = string(body.reason, 'reason', 500);
    if (reason.error || !reason.value) return reason.error ? reason : { error: 'Provide a reason for the cash adjustment.' };
    return { value: { direction: body.direction, amount: parsedAmount.value, reason: reason.value } };
};

export const validateCashDrawerCloseInput = (body) => {
    const invalid = validateBase(
        body,
        ['denominations', 'floatReturnAmount', 'floatReceiverUserId', 'salesHandoverAmount', 'salesReceiverUserId', 'notes'],
        'cash drawer closing',
    );
    if (invalid) return invalid;
    const rows = denominations(body.denominations);
    if (rows.error) return rows;
    const floatReturn = amount(body.floatReturnAmount, 'floatReturnAmount', true);
    if (floatReturn.error) return floatReturn;
    const salesHandover = amount(body.salesHandoverAmount, 'salesHandoverAmount', true);
    if (salesHandover.error) return salesHandover;
    if (Math.round((floatReturn.value + salesHandover.value) * 100) !== Math.round(rows.total * 100)) {
        return { error: 'Float returned and sales handed over must equal the denomination total.' };
    }
    const floatReceiver = floatReturn.value > 0
        ? parseId(body, 'floatReceiverUserId', 'float receiver')
        : { value: null };
    if (floatReceiver.error) return floatReceiver;
    const salesReceiver = salesHandover.value > 0
        ? parseId(body, 'salesReceiverUserId', 'sales cash receiver')
        : { value: null };
    if (salesReceiver.error) return salesReceiver;
    const notes = string(body.notes, 'notes', 1000);
    if (notes.error) return notes;
    return {
        value: {
            denominations: rows.value,
            actualCash: rows.total,
            floatReturnAmount: floatReturn.value,
            floatReceiverUserId: floatReceiver.value,
            salesHandoverAmount: salesHandover.value,
            salesReceiverUserId: salesReceiver.value,
            notes: notes.value,
        },
    };
};

export const validateCashDrawerReportQuery = (query) => {
    if (!dateOnly(query.from) || !dateOnly(query.to) || query.from > query.to) {
        return { error: 'Provide a valid report range using from and to YYYY-MM-DD dates.' };
    }
    const allBranches = query.allBranches === 'true';
    const branchId = query.branchId;
    if (branchId !== undefined && !uuid(branchId)) return { error: 'branchId must be a valid branch identifier.' };
    const span = (Date.parse(`${query.to}T00:00:00.000Z`) - Date.parse(`${query.from}T00:00:00.000Z`)) / 86_400_000;
    if (span > 366) return { error: 'Cash drawer reports cannot exceed 367 days.' };
    return { value: { from: query.from, to: query.to, allBranches, branchId } };
};

export const validateHandoverConfirmationInput = (body) => {
    const invalid = validateBase(body, [], 'handover confirmation');
    return invalid || { value: {} };
};

export const validateAdjustmentDecisionInput = (body) => {
    const invalid = validateBase(body, ['decision'], 'adjustment decision');
    if (invalid) return invalid;
    if (!['approve', 'reject'].includes(body.decision)) return { error: 'decision must be approve or reject.' };
    return { value: { decision: body.decision } };
};