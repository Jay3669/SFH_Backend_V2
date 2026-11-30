import { CREATED, OPERATION_SUCCESS } from '../function/response.js';
import {
    closeCashDrawer,
    confirmCashDrawerHandover,
    decideCashDrawerAdjustment,
    getCashDrawerRecipients,
    getCashDrawerReport,
    getCashDrawerSession,
    issueAdditionalFloat,
    openCashDrawer,
    requestCashDrawerAdjustment,
    verifyCashDrawer,
} from '../services/cashDrawerService.js';

const forward = (handler) => async (req, res, next) => {
    try {
        return await handler(req, res);
    } catch (error) {
        return next(error);
    }
};

export const cashDrawerRecipientsController = forward(async (req, res) =>
    res.status(200).json(OPERATION_SUCCESS('Cash receivers loaded.', await getCashDrawerRecipients())));

export const cashDrawerSessionController = forward(async (req, res) =>
    res.status(200).json(OPERATION_SUCCESS('Cash drawer session loaded.', await getCashDrawerSession(req.query))));

export const openCashDrawerController = forward(async (req, res) =>
    res.status(201).json(CREATED('Cash drawer opened; recipient confirmation is required.', await openCashDrawer(req.body, req.user.id))));

export const closeCashDrawerController = forward(async (req, res) =>
    res.status(200).json(OPERATION_SUCCESS('Cash count submitted; handover confirmation is required.', await closeCashDrawer(req.params.drawerId, req.body, req.user.id))));

export const additionalFloatController = forward(async (req, res) =>
    res.status(201).json(CREATED('Additional float issued; recipient confirmation is required.', await issueAdditionalFloat(req.body, req.user.id))));

export const cashAdjustmentController = forward(async (req, res) =>
    res.status(201).json(CREATED('Cash adjustment submitted for approval.', await requestCashDrawerAdjustment(req.params.drawerId, req.body, req.user.id))));

export const cashAdjustmentDecisionController = forward(async (req, res) =>
    res.status(200).json(OPERATION_SUCCESS('Cash adjustment reviewed.', await decideCashDrawerAdjustment(req.params.adjustmentId, req.body, req.user.id))));

export const cashHandoverConfirmationController = forward(async (req, res) =>
    res.status(200).json(OPERATION_SUCCESS('Cash handover confirmed.', await confirmCashDrawerHandover(req.params.handoverId, req.body, req.user.id))));

export const verifyCashDrawerController = forward(async (req, res) =>
    res.status(200).json(OPERATION_SUCCESS('Cash drawer verified by Admin.', await verifyCashDrawer(req.params.drawerId, req.user.id))));

export const cashDrawerReportController = forward(async (req, res) =>
    res.status(200).json(OPERATION_SUCCESS('Cash drawer report loaded.', await getCashDrawerReport(req.query, req.user.role))));