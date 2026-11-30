import { CREATED, OPERATION_SUCCESS } from '../function/response.js';
import {
    assignStaffRole,
    listRoles,
    listStaffRoles,
    removeStaffRole,
    updateStaffRole,
} from '../services/staffRoleService.js';

export const listRolesController = async (req, res, next) => {
    try { return res.status(200).json(OPERATION_SUCCESS('Roles loaded.', await listRoles())); }
    catch (error) { return next(error); }
};

export const assignStaffRoleController = async (req, res, next) => {
    try {
        return res.status(201).json(CREATED(
            'Role assigned.',
            await assignStaffRole(req.params.staffId, req.body, req.user.id),
        ));
    } catch (error) { return next(error); }
};

export const listStaffRolesController = async (req, res, next) => {
    try {
        return res.status(200).json(OPERATION_SUCCESS(
            'Staff role assignments loaded.',
            await listStaffRoles(req.params.staffId),
        ));
    } catch (error) { return next(error); }
};

export const updateStaffRoleController = async (req, res, next) => {
    try {
        return res.status(200).json(OPERATION_SUCCESS(
            'Role assignment updated.',
            await updateStaffRole(req.params.staffId, req.params.assignmentId, req.body, req.user.id),
        ));
    } catch (error) { return next(error); }
};

export const removeStaffRoleController = async (req, res, next) => {
    try {
        return res.status(200).json(OPERATION_SUCCESS(
            'Role assignment removed.',
            await removeStaffRole(req.params.staffId, req.params.assignmentId, req.user.id),
        ));
    } catch (error) { return next(error); }
};
