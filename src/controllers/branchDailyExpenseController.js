import Branch from '../models/branch.model.js';
import { BAD_REQUEST, NOT_FOUND, OPERATION_SUCCESS } from '../function/response.js';
import {
    getBranchDailyExpenseSettings,
    saveBranchDailyExpenseSettings,
} from '../services/branchDailyExpenseService.js';
import { validateBranchDailyExpenseInput } from '../validators/branchDailyExpenseValidator.js';

const branchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const validateBranchId = (branchId, res) => {
    if (!branchIdPattern.test(branchId)) {
        res.status(400).json(BAD_REQUEST('branchId must be a valid branch identifier.'));
        return false;
    }
    return true;
};

export const getBranchDailyExpenses = async (req, res, next) => {
    try {
        if (!validateBranchId(req.params.branchId, res)) return;
        if (!await Branch.findByPk(req.params.branchId)) {
            return res.status(404).json(NOT_FOUND('Branch not found.'));
        }
        const settings = await getBranchDailyExpenseSettings(req.params.branchId);
        return res.status(200).json(OPERATION_SUCCESS('Branch daily expenses loaded.', settings));
    } catch (error) {
        return next(error);
    }
};

export const updateBranchDailyExpenses = async (req, res, next) => {
    try {
        if (!validateBranchId(req.params.branchId, res)) return;
        const { value, error } = validateBranchDailyExpenseInput(req.body);
        if (error) return res.status(400).json(BAD_REQUEST(error));
        if (!await Branch.findByPk(req.params.branchId)) {
            return res.status(404).json(NOT_FOUND('Branch not found.'));
        }
        const settings = await saveBranchDailyExpenseSettings(
            req.params.branchId,
            value,
            req.user.id,
        );
        return res.status(200).json(OPERATION_SUCCESS('Branch daily expenses updated.', settings));
    } catch (error) {
        return next(error);
    }
};
