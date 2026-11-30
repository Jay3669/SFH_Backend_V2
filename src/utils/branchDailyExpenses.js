const expenseTypes = [
    { field: 'dailyRent', category: 'Rent', description: 'Daily branch rent' },
    { field: 'dailyElectricityBill', category: 'Electricity bill', description: 'Daily branch electricity bill' },
    { field: 'dailyMaintenance', category: 'Maintenance charges', description: 'Daily branch maintenance charges' },
];

export function buildBranchDailyExpenseRows({ from, to, activityDates, settings }) {
    const configurations = [...settings].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    const activeDates = [...new Set(activityDates)]
        .filter((date) => date >= from && date <= to)
        .sort();

    return activeDates.flatMap((date) => {
        let configuration;
        for (const candidate of configurations) {
            if (candidate.effectiveFrom > date) break;
            configuration = candidate;
        }
        if (!configuration) return [];

        return expenseTypes.flatMap(({ field, category, description }) => {
            const amount = Math.round(Number(configuration[field] || 0) * 100) / 100;
            if (amount <= 0) return [];
            return [{
                id: `daily-expense-${date}-${field}`,
                expenseDate: date,
                category,
                description,
                amount,
                source: 'recurring',
            }];
        });
    });
}
