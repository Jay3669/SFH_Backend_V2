import { col, fn } from 'sequelize';
import database from '../config/database.js';
import User from '../models/user.model.js';
import { Role } from '../models/auth.model.js';
import { StaffRoleAssignment } from '../models/staffRole.model.js';

export class StaffRoleError extends Error {
    constructor(statusCode, message, code = 'STAFF_ROLE_ERROR') {
        super(message);
        this.name = 'StaffRoleError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value));

export const listRoles = async () => {
    const [roles, assignments] = await Promise.all([
        Role.findAll({ order: [['id', 'ASC']], raw: true }),
        StaffRoleAssignment.findAll({
            attributes: [
                'roleId',
                [fn('COUNT', fn('DISTINCT', col('staffId'))), 'assignedStaffCount'],
            ],
            where: { status: 'active' },
            group: ['roleId'],
            raw: true,
        }),
    ]);
    const assignedStaffByRole = new Map(
        assignments.map((assignment) => [assignment.roleId, Number(assignment.assignedStaffCount)]),
    );
    return roles.map((role) => ({
        ...role,
        assignedStaffCount: assignedStaffByRole.get(role.id) || 0,
    }));
};

export const assignStaffRole = async (staffId, body, actorId) =>
    database.sequelize.transaction(async (transaction) => {
        const staff = await User.findByPk(staffId, { transaction });
        if (!staff) throw new StaffRoleError(404, 'Staff not found.', 'STAFF_NOT_FOUND');
        const role = await Role.findByPk(body.roleId, { transaction });
        if (!role) throw new StaffRoleError(404, 'Role not found.', 'ROLE_NOT_FOUND');
        if (!isDate(body.effectiveFrom)) {
            throw new StaffRoleError(400, 'effectiveFrom must be YYYY-MM-DD.', 'VALIDATION_ERROR');
        }
        const existing = await StaffRoleAssignment.findOne({
            where: { staffId, roleId: body.roleId, status: 'active' },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (existing) {
            throw new StaffRoleError(409, 'This role is already assigned to the employee.', 'DUPLICATE_ROLE_ASSIGNMENT');
        }
        return StaffRoleAssignment.create({
            staffId,
            roleId: body.roleId,
            effectiveFrom: body.effectiveFrom,
            effectiveTo: body.effectiveTo || null,
            status: 'active',
            createdBy: actorId,
            updatedBy: actorId,
        }, { transaction });
    });

export const listStaffRoles = async (staffId) => StaffRoleAssignment.findAll({
    where: { staffId },
    order: [['effectiveFrom', 'DESC'], ['createdAt', 'DESC']],
});

export const updateStaffRole = async (staffId, assignmentId, body, actorId) =>
    database.sequelize.transaction(async (transaction) => {
        const assignment = await StaffRoleAssignment.findOne({
            where: { id: assignmentId, staffId },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!assignment) {
            throw new StaffRoleError(404, 'Role assignment not found.', 'ASSIGNMENT_NOT_FOUND');
        }
        if (body.effectiveFrom) {
            if (!isDate(body.effectiveFrom)) {
                throw new StaffRoleError(400, 'effectiveFrom must be YYYY-MM-DD.', 'VALIDATION_ERROR');
            }
            assignment.effectiveFrom = body.effectiveFrom;
        }
        if (body.effectiveTo !== undefined) assignment.effectiveTo = body.effectiveTo || null;
        if (body.status) assignment.status = body.status;
        assignment.updatedBy = actorId;
        await assignment.save({ transaction });
        return assignment;
    });

export const removeStaffRole = async (staffId, assignmentId, actorId) =>
    database.sequelize.transaction(async (transaction) => {
        const assignment = await StaffRoleAssignment.findOne({
            where: { id: assignmentId, staffId },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!assignment) {
            throw new StaffRoleError(404, 'Role assignment not found.', 'ASSIGNMENT_NOT_FOUND');
        }
        await assignment.update({
            status: 'inactive',
            effectiveTo: new Date().toISOString().slice(0, 10),
            updatedBy: actorId,
        }, { transaction });
        return { id: assignment.id, status: 'inactive' };
    });
