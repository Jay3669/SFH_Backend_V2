const fields = ['dailyRent', 'dailyElectricityBill', 'dailyMaintenance'];
const maximumAmount = 999_999_999_999.99;

export function validateBranchDailyExpenseInput(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'A daily expense settings object is required.' };
    }

    const unsupported = Object.keys(input).find((key) => !fields.includes(key));
    if (unsupported) return { error: `Unsupported daily expense field: ${unsupported}.` };

    const value = {};
    for (const field of fields) {
        const amount = input[field];
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > maximumAmount) {
            return { error: `${field} must be a number from 0 to ${maximumAmount}.` };
        }
        const rounded = Math.round(amount * 100) / 100;
        if (Math.abs(amount - rounded) > Number.EPSILON * Math.max(1, Math.abs(amount)) * 8) {
            return { error: `${field} must have at most 2 decimal places.` };
        }
        value[field] = rounded;
    }

    return { value };
}
