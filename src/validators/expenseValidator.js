const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAYMENT_METHODS = new Set(['cash', 'upi', 'card', 'bank_transfer', 'credit']);
const PAYMENT_TENDER_METHODS = new Set(['cash', 'upi', 'card', 'bank_transfer']);
const EXPENSE_FIELDS = new Set([
    'branchId',
    'expenseDate',
    'expenseTime',
    'categoryId',
    'expenseName',
    'quantity',
    'unit',
    'unitPrice',
    'amount',
    'paymentMethod',
    'paidTo',
    'vendorId',
    'invoiceNumber',
    'description',
    'intent',
    'requestKey',
]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isDateOnly = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const text = (value, label, maxLength, required = false) => {
    if (typeof value !== 'string') return required ? { error: `${label} is required.` } : { value: null };
    const trimmed = value.trim();
    if (required && !trimmed) return { error: `${label} is required.` };
    if (trimmed.length > maxLength) return { error: `${label} must be ${maxLength} characters or fewer.` };
    return { value: trimmed || null };
};
const number = (value, label, { min = 0, max = 999999999999.99, decimals = 2 } = {}) => {
    if (value === undefined || value === null || value === '') return { value: null };
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
        return { error: `${label} must be between ${min} and ${max}.` };
    }
    const factor = 10 ** decimals;
    if (Math.round(parsed * factor) / factor !== parsed) {
        return { error: `${label} supports at most ${decimals} decimal places.` };
    }
    return { value: parsed };
};
const unknownFieldError = (body, allowed, label) => {
    const unknown = Object.keys(body).find((key) => !allowed.has(key));
    return unknown ? { error: `Unknown ${label} field "${unknown}".` } : null;
};

export const isValidExpenseUuid = (value) => typeof value === 'string' && UUID_PATTERN.test(value);

export const validateExpenseInput = (body, { partial = false } = {}) => {
    if (!isObject(body)) return { error: 'A JSON or multipart form object is required.' };
    const unknown = unknownFieldError(body, EXPENSE_FIELDS, 'expense');
    if (unknown) return unknown;

    const value = {};
    if (body.branchId !== undefined) {
        if (!isValidExpenseUuid(body.branchId)) return { error: 'branchId must be a valid branch identifier.' };
        value.branchId = body.branchId;
    }
    if (!partial || body.expenseDate !== undefined) {
        if (!isDateOnly(body.expenseDate)) return { error: 'expenseDate must be a valid YYYY-MM-DD date.' };
        value.expenseDate = body.expenseDate;
    }
    if (body.expenseTime !== undefined || !partial) {
        if (body.expenseTime && !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(body.expenseTime)) {
            return { error: 'expenseTime must use HH:MM or HH:MM:SS.' };
        }
        value.expenseTime = body.expenseTime || null;
    }
    if (!partial || body.categoryId !== undefined) {
        if (!isValidExpenseUuid(body.categoryId)) return { error: 'categoryId must be a valid category identifier.' };
        value.categoryId = body.categoryId;
    }
    if (!partial || body.expenseName !== undefined) {
        const field = text(body.expenseName, 'expenseName', 160, true);
        if (field.error) return field;
        value.expenseName = field.value;
    }
    if (body.quantity !== undefined || body.unitPrice !== undefined) {
        const quantity = number(body.quantity, 'quantity', { min: 0.001, max: 99999999999.999, decimals: 3 });
        if (quantity.error) return quantity;
        const unitPrice = number(body.unitPrice, 'unitPrice', { min: 0, max: 999999999999.99 });
        if (unitPrice.error) return unitPrice;
        if ((quantity.value === null) !== (unitPrice.value === null)) {
            return { error: 'quantity and unitPrice must be provided together.' };
        }
        value.quantity = quantity.value;
        value.unitPrice = unitPrice.value;
    }
    if (body.unit !== undefined || body.quantity !== undefined) {
        const field = text(body.unit, 'unit', 24);
        if (field.error) return field;
        value.unit = field.value;
    }
    if (!partial || body.amount !== undefined) {
        const field = number(body.amount, 'amount', { min: 0.01 });
        if (field.error) return field;
        if (field.value === null) return { error: 'amount is required.' };
        value.amount = field.value;
    }
    if (!partial || body.paymentMethod !== undefined) {
        if (!PAYMENT_METHODS.has(body.paymentMethod)) {
            return { error: 'paymentMethod must be cash, upi, card, bank_transfer, or credit.' };
        }
        value.paymentMethod = body.paymentMethod;
    }
    for (const [fieldName, label, limit] of [
        ['paidTo', 'paidTo', 160],
        ['invoiceNumber', 'invoiceNumber', 80],
        ['description', 'description', 1000],
    ]) {
        if (body[fieldName] !== undefined || (!partial && fieldName === 'description')) {
            const field = text(body[fieldName], label, limit);
            if (field.error) return field;
            value[fieldName] = field.value;
        }
    }
    if (body.vendorId !== undefined) {
        if (body.vendorId !== '' && !isValidExpenseUuid(body.vendorId)) {
            return { error: 'vendorId must be a valid vendor identifier.' };
        }
        value.vendorId = body.vendorId || null;
    }
    if (body.requestKey !== undefined) {
        if (!isValidExpenseUuid(body.requestKey)) return { error: 'requestKey must be a valid UUID.' };
        value.requestKey = body.requestKey;
    }
    if (body.intent !== undefined && !['draft', 'submit'].includes(body.intent)) {
        return { error: 'intent must be draft or submit.' };
    }
    value.intent = body.intent || 'submit';

    if (value.quantity !== undefined && value.quantity !== null &&
        value.unitPrice !== undefined && value.unitPrice !== null &&
        value.amount !== undefined) {
        const calculated = Math.round(value.quantity * value.unitPrice * 100) / 100;
        if (Math.abs(calculated - value.amount) > 0.01) {
            return { error: 'amount must equal quantity multiplied by unitPrice.' };
        }
    }
    return { value };
};

export const validateExpensePaymentInput = (body) => {
    if (!isObject(body)) return { error: 'A JSON object is required.' };
    const allowed = new Set(['amount', 'paymentMethod', 'paidAt', 'referenceNumber', 'branchId']);
    const unknown = unknownFieldError(body, allowed, 'payment');
    if (unknown) return unknown;
    const amount = number(body.amount, 'amount', { min: 0.01 });
    if (amount.error) return amount;
    if (!amount.value) return { error: 'amount is required.' };
    if (!PAYMENT_TENDER_METHODS.has(body.paymentMethod)) {
        return { error: 'paymentMethod must be cash, upi, card, or bank_transfer.' };
    }
    let paidAt = new Date();
    if (body.paidAt !== undefined) {
        paidAt = new Date(body.paidAt);
        if (Number.isNaN(paidAt.getTime())) return { error: 'paidAt must be a valid date and time.' };
    }
    const referenceNumber = text(body.referenceNumber, 'referenceNumber', 100);
    if (referenceNumber.error) return referenceNumber;
    if (body.branchId !== undefined && !isValidExpenseUuid(body.branchId)) {
        return { error: 'branchId must be a valid branch identifier.' };
    }
    return {
        value: {
            amount: amount.value,
            paymentMethod: body.paymentMethod,
            paidAt,
            referenceNumber: referenceNumber.value,
            branchId: body.branchId,
        },
    };
};

export const validateExpenseReason = (body, { required = true } = {}) => {
    if (!isObject(body)) return { error: 'A JSON object is required.' };
    const reason = text(body.reason, 'reason', 1000, required);
    if (reason.error) return reason;
    return { value: reason.value };
};

export const validateExpenseCategoryInput = (body, { partial = false } = {}) => {
    if (!isObject(body)) return { error: 'A JSON object is required.' };
    const allowed = new Set(['name', 'isActive', 'branchId']);
    const unknown = unknownFieldError(body, allowed, 'category');
    if (unknown) return unknown;
    const value = {};
    if (!partial || body.name !== undefined) {
        const name = text(body.name, 'name', 80, true);
        if (name.error) return name;
        value.name = name.value;
    }
    if (body.isActive !== undefined) {
        if (typeof body.isActive !== 'boolean') return { error: 'isActive must be a boolean.' };
        value.isActive = body.isActive;
    }
    if (body.branchId !== undefined) {
        if (body.branchId !== null && !isValidExpenseUuid(body.branchId)) {
            return { error: 'branchId must be a valid branch identifier or null.' };
        }
        value.branchId = body.branchId;
    }
    return { value };
};

export const validateExpenseVendorInput = (body, { partial = false } = {}) => {
    if (!isObject(body)) return { error: 'A JSON object is required.' };
    const allowed = new Set(['name', 'contact', 'branchId', 'isActive']);
    const unknown = unknownFieldError(body, allowed, 'vendor');
    if (unknown) return unknown;
    const value = {};
    if (!partial || body.name !== undefined) {
        const name = text(body.name, 'name', 160, true);
        if (name.error) return name;
        value.name = name.value;
    }
    if (body.contact !== undefined) {
        const contact = text(body.contact, 'contact', 80);
        if (contact.error) return contact;
        value.contact = contact.value;
    }
    if (body.isActive !== undefined) {
        if (typeof body.isActive !== 'boolean') return { error: 'isActive must be a boolean.' };
        value.isActive = body.isActive;
    }
    if (body.branchId !== undefined) {
        if (!isValidExpenseUuid(body.branchId)) return { error: 'branchId must be a valid branch identifier.' };
        value.branchId = body.branchId;
    }
    return { value };
};

export const validateBranchExpenseSettings = (body) => {
    if (!isObject(body)) return { error: 'A JSON object is required.' };
    const allowed = new Set(['perExpenseLimit', 'dailyLimit', 'receiptRequiredAbove']);
    const unknown = unknownFieldError(body, allowed, 'expense settings');
    if (unknown) return unknown;
    const fields = {};
    for (const [key, label] of [
        ['perExpenseLimit', 'perExpenseLimit'],
        ['dailyLimit', 'dailyLimit'],
        ['receiptRequiredAbove', 'receiptRequiredAbove'],
    ]) {
        if (!(key in body)) continue;
        if (key === 'receiptRequiredAbove' && (body[key] === null || body[key] === '')) {
            fields[key] = null;
            continue;
        }
        const field = number(body[key], label, { min: 0 });
        if (field.error) return field;
        fields[key] = field.value;
    }
    if (Object.keys(fields).length === 0) return { error: 'Provide at least one expense setting.' };
    return { value: fields };
};
