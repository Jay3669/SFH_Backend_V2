const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TENDERS = ['cash', 'card', 'upi'];
const MONEY_MAX = 999_999_999_999.99;

const money = (value, label, positive = false) => {
    if (typeof value !== 'number' || !Number.isFinite(value) ||
        value < (positive ? 0.01 : 0) || value > MONEY_MAX) {
        return { error: `${label} must be a valid ${positive ? 'positive' : 'non-negative'} amount.` };
    }
    const rounded = Math.round(value * 100) / 100;
    if (Math.abs(value - rounded) > Number.EPSILON * Math.max(1, Math.abs(value)) * 8) {
        return { error: `${label} must have at most 2 decimal places.` };
    }
    return { value: rounded };
};

const validateChanges = (changes) => {
    if (!isObject(changes)) return { error: 'Correction changes must be an object.' };
    const allowed = new Set([
        'items', 'discountAmount', 'packingCharge', 'paymentMethod',
        'paymentBreakdown', 'cashReceived', 'voidBill',
    ]);
    const unknown = Object.keys(changes).find((field) => !allowed.has(field));
    if (unknown) return { error: `Unsupported bill correction field: ${unknown}.` };
    if (Object.keys(changes).length === 0) return { error: 'Provide at least one bill correction.' };

    const value = {};
    if (changes.items !== undefined) {
        if (!Array.isArray(changes.items) || changes.items.length < 1 || changes.items.length > 50) {
            return { error: 'Corrected items must contain from 1 to 50 menu items.' };
        }
        const ids = new Set();
        const items = [];
        for (const item of changes.items) {
            if (!isObject(item) ||
                Object.keys(item).some((field) => !['menuItemId', 'quantity'].includes(field)) ||
                typeof item.menuItemId !== 'string' || !UUID_PATTERN.test(item.menuItemId) ||
                !Number.isInteger(item.quantity) || item.quantity < 0 || item.quantity > 1000) {
                return { error: 'Each corrected item requires a valid menuItemId and a whole quantity from 0 to 1000.' };
            }
            if (ids.has(item.menuItemId)) return { error: 'A corrected menu item can only appear once.' };
            ids.add(item.menuItemId);
            items.push({ menuItemId: item.menuItemId, quantity: item.quantity });
        }
        if (items.every((item) => item.quantity === 0)) {
            return { error: 'Keep at least one item or set voidBill to true.' };
        }
        value.items = items;
    }

    for (const field of ['discountAmount', 'packingCharge', 'cashReceived']) {
        if (changes[field] !== undefined) {
            const parsed = money(changes[field], field);
            if (parsed.error) return parsed;
            value[field] = parsed.value;
        }
    }
    if (changes.paymentMethod !== undefined) {
        if (!['cash', 'card', 'upi', 'split'].includes(changes.paymentMethod)) {
            return { error: 'paymentMethod must be cash, card, upi, or split.' };
        }
        value.paymentMethod = changes.paymentMethod;
    }
    if (changes.paymentBreakdown !== undefined) {
        if (!isObject(changes.paymentBreakdown) ||
            Object.keys(changes.paymentBreakdown).length < 1 ||
            Object.keys(changes.paymentBreakdown).length > 3 ||
            Object.keys(changes.paymentBreakdown).some((method) => !TENDERS.includes(method))) {
            return { error: 'paymentBreakdown must contain one to three supported tender amounts.' };
        }
        const paymentBreakdown = {};
        for (const [method, amount] of Object.entries(changes.paymentBreakdown)) {
            const parsed = money(amount, `paymentBreakdown.${method}`, true);
            if (parsed.error) return parsed;
            paymentBreakdown[method] = parsed.value;
        }
        value.paymentBreakdown = paymentBreakdown;
    }
    if (changes.voidBill !== undefined) {
        if (typeof changes.voidBill !== 'boolean') return { error: 'voidBill must be a boolean.' };
        if (!changes.voidBill) return { error: 'Set voidBill to true to void a bill.' };
        value.voidBill = true;
    }
    if (value.voidBill && value.items && value.items.length > 0) {
        return { error: 'A voided bill cannot contain corrected items.' };
    }
    return { value };
};

export const validateCreateBillCorrectionInput = (body) => {
    if (!isObject(body) || Object.keys(body).some((field) => !['reason', 'changes'].includes(field))) {
        return { error: 'Provide only a reason and bill correction changes.' };
    }
    if (typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.trim().length > 500) {
        return { error: 'A correction reason between 3 and 500 characters is required.' };
    }
    const changes = validateChanges(body.changes);
    if (changes.error) return changes;
    return { value: { reason: body.reason.trim(), changes: changes.value } };
};

export const validateBillCorrectionDecisionInput = (body) => {
    if (!isObject(body) ||
        Object.keys(body).some((field) => !['decision', 'note', 'changes'].includes(field))) {
        return { error: 'Provide a decision, optional review note, and optional corrected changes.' };
    }
    if (!['approve', 'decline'].includes(body.decision)) {
        return { error: 'decision must be approve or decline.' };
    }
    if (body.decision === 'decline' && body.changes !== undefined) {
        return { error: 'Changes cannot be applied when declining a request.' };
    }
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 500) return { error: 'Review note cannot exceed 500 characters.' };
    if (body.decision === 'decline' && note.length < 3) {
        return { error: 'A reason is required when declining a correction request.' };
    }
    if (body.changes === undefined) return { value: { decision: body.decision, note: note || null } };
    const changes = validateChanges(body.changes);
    if (changes.error) return changes;
    return { value: { decision: body.decision, note: note || null, changes: changes.value } };
};

export const validateSettleBillCorrectionInput = (body) => {
    if (!isObject(body) || Object.keys(body).some((field) => !['settlementDate', 'note'].includes(field))) {
        return { error: 'Provide only a settlement date and note.' };
    }
    if (typeof body.settlementDate !== 'string' || !DATE_PATTERN.test(body.settlementDate) ||
        Number.isNaN(new Date(`${body.settlementDate}T00:00:00.000Z`).getTime()) ||
        new Date(`${body.settlementDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== body.settlementDate) {
        return { error: 'settlementDate must be a valid YYYY-MM-DD date.' };
    }
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length < 3 || note.length > 500) {
        return { error: 'A settlement confirmation note between 3 and 500 characters is required.' };
    }
    return { value: { settlementDate: body.settlementDate, note } };
};

export const validateListProductionSalesQuery = (query) => {
    const dateOnly = (value) => typeof value === 'string' && DATE_PATTERN.test(value) &&
        !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime()) &&
        new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
    if (!dateOnly(query.from) || !dateOnly(query.to) || query.from > query.to) {
        return { error: 'from and to must be valid dates with from no later than to.' };
    }
    const span = (new Date(`${query.to}T00:00:00.000Z`) - new Date(`${query.from}T00:00:00.000Z`)) /
        (24 * 60 * 60 * 1000);
    if (span > 366) return { error: 'Bill history date ranges cannot exceed 367 days.' };
    const page = query.page === undefined ? 1 : Number(query.page);
    const limit = query.limit === undefined ? 20 : Number(query.limit);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return { error: 'Page must be positive and limit must be from 1 to 100.' };
    }
    if (query.paymentStatus && !['completed', 'cancelled', 'all'].includes(query.paymentStatus)) {
        return { error: 'paymentStatus must be completed, cancelled, or all.' };
    }
    const search = typeof query.search === 'string' ? query.search.trim() : '';
    if (search.length > 80) return { error: 'search cannot exceed 80 characters.' };
    return {
        value: {
            from: query.from,
            to: query.to,
            page,
            limit,
            search,
            paymentStatus: query.paymentStatus || 'all',
        },
    };
};

export const validateListBillCorrectionsQuery = (query) => {
    if (query.status && !['pending', 'approved', 'declined', 'all'].includes(query.status)) {
        return { error: 'status must be pending, approved, declined, or all.' };
    }
    return { value: { status: query.status || 'pending' } };
};
