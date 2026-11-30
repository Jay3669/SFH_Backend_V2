import { CREATED, OPERATION_SUCCESS } from '../function/response.js';
import {
    confirmBranchInvestmentCollection,
    getBranchInvestmentReport,
    getBranchInvestmentSettings,
    updateBranchInvestmentSettings,
} from '../services/branchInvestmentService.js';

export const readBranchInvestmentSettingsController = async (req, res, next) => {
    try {
        return res.status(200).json(OPERATION_SUCCESS(
            'Branch investment settings loaded.',
            await getBranchInvestmentSettings(),
        ));
    } catch (error) {
        return next(error);
    }
};

export const updateBranchInvestmentSettingsController = async (req, res, next) => {
    try {
        return res.status(200).json(OPERATION_SUCCESS(
            'Branch investment settings updated.',
            await updateBranchInvestmentSettings(req.body, req.user.id),
        ));
    } catch (error) {
        return next(error);
    }
};

export const readBranchInvestmentReportController = async (req, res, next) => {
    try {
        const result = await getBranchInvestmentReport(req.query);
        return res.status(200).json(OPERATION_SUCCESS(
            'Branch investment report loaded.',
            {
                summary: result.summary,
                selectedDay: result.selectedDay,
                history: result.history,
            },
            result.pagination,
        ));
    } catch (error) {
        return next(error);
    }
};

export const confirmBranchInvestmentCollectionController = async (req, res, next) => {
    try {
        return res.status(201).json(CREATED(
            'Branch investment recovery confirmed.',
            await confirmBranchInvestmentCollection(req.body, req.user.id),
        ));
    } catch (error) {
        return next(error);
    }
};
