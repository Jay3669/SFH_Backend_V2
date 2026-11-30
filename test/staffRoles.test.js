import test from 'node:test';
import assert from 'node:assert/strict';
import { Role } from '../src/models/auth.model.js';
import { StaffRoleAssignment } from '../src/models/staffRole.model.js';
import { listRoles } from '../src/services/staffRoleService.js';

test('staff role list includes distinct active assignment counts and reflects unassignment', async (t) => {
    const roles = [
        { id: 'cashier', name: 'Cashier' },
        { id: 'manager', name: 'Manager' },
        { id: 'employee', name: 'Employee' },
    ];
    let activeCounts = { cashier: 2, manager: 1 };
    t.mock.method(Role, 'findAll', async (options) => {
        assert.deepEqual(options.order, [['id', 'ASC']]);
        assert.equal(options.raw, true);
        return roles;
    });
    t.mock.method(StaffRoleAssignment, 'findAll', async (options) => {
        assert.deepEqual(options.where, { status: 'active' });
        assert.deepEqual(options.group, ['roleId']);
        assert.equal(options.raw, true);
        return Object.entries(activeCounts).map(([roleId, assignedStaffCount]) => ({
            roleId,
            assignedStaffCount: String(assignedStaffCount),
        }));
    });
    const beforeUnassignment = await listRoles();
    assert.deepEqual(beforeUnassignment.map(({ id, assignedStaffCount }) => [
        id,
        assignedStaffCount,
    ]), [
        ['cashier', 2],
        ['manager', 1],
        ['employee', 0],
    ]);

    activeCounts = { cashier: 1, manager: 1 };
    const afterUnassignment = await listRoles();
    assert.equal(afterUnassignment.find((role) => role.id === 'cashier').assignedStaffCount, 1);
    assert.equal(afterUnassignment.find((role) => role.id === 'manager').assignedStaffCount, 1);
});
