import { Op } from 'sequelize';
import BranchDailyExpenseSetting from '../models/branchDailyExpenseSetting.model.js';
import { getApplicationSettingsRecord } from './applicationSettingsService.js';

const defaultAmounts = {
    dailyRent: 0,
    dailyElectricityBill: 0,
    dailyMaintenance: 0,
};

const currentBusinessDate = async () => {
    const settings = await getApplicationSettingsRecord();
    const timeZone = settings.settings?.regional?.timeZone || 'Asia/Kolkata';
    const parts = new Intl.DateTimeFormat('en', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());
    const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${date.year}-${date.month}-${date.day}`;
};

const toResponse = (setting, branchId, effectiveFrom = null) => ({
    branchId,
    effectiveFrom: setting?.effectiveFrom ?? effectiveFrom,
    dailyRent: Number(setting?.dailyRent ?? 0),
    dailyElectricityBill: Number(setting?.dailyElectricityBill ?? 0),
    dailyMaintenance: Number(setting?.dailyMaintenance ?? 0),
});

export const getBranchDailyExpenseSettings = async (branchId) => {
    const today = await currentBusinessDate();
    const setting = await BranchDailyExpenseSetting.findOne({
        where: { branchId, effectiveFrom: { [Op.lte]: today } },
        order: [['effectiveFrom', 'DESC']],
    });
    return toResponse(setting, branchId);
};

export const saveBranchDailyExpenseSettings = async (branchId, amounts, actorId) => {
    const effectiveFrom = await currentBusinessDate();
    const [setting, created] = await BranchDailyExpenseSetting.findOrCreate({
        where: { branchId, effectiveFrom },
        defaults: {
            ...defaultAmounts,
            ...amounts,
            branchId,
            effectiveFrom,
            createdBy: actorId,
            updatedBy: actorId,
        },
    });
    if (!created) {
        await setting.update({ ...amounts, updatedBy: actorId });
    }
    return toResponse(setting, branchId, effectiveFrom);
};
