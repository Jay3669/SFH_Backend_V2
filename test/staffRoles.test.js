import test from 'node:test';
import assert from 'node:assert/strict';
import { Role } from '../src/models/auth.model.js';
import User from '../src/models/user.model.js';
import { StaffRoleAssignment } from '../src/models/staffRole.model.js';
import { listRoles } from '../src/services/staffRoleService.js';

test('staff role list counts active assignments or the primary role when no assignment exists', async (t) => {
    const roles = [
        { id: 'admin', name: 'Administrator' },
        { id: 'manager', name: 'Manager' },
        { id: 'cashier', name: 'Cashier' },
        { id: 'employee', name: 'Employee' },
    ];
    const users = [
        { id: 'admin-id', role: 'admin' },
        { id: 'manager-one', role: 'manager' },
        { id: 'manager-two', role: 'manager' },
        { id: 'cashier-one', role: 'cashier' },
    ];
    let activeAssignments = [
        { staffId: 'manager-one', roleId: 'manager' },
        { staffId: 'manager-two', roleId: 'cashier' },
        { staffId: 'cashier-one', roleId: 'cashier' },
    ];
    t.mock.method(Role, 'findAll', async (options) => {
        assert.deepEqual(options.order, [['id', 'ASC']]);
        assert.equal(options.raw, true);
        return roles;
    });
    t.mock.method(StaffRoleAssignment, 'findAll', async (options) => {
        assert.deepEqual(options.attributes, ['staffId', 'roleId']);
        assert.deepEqual(options.where, { status: 'active' });
        assert.equal(options.raw, true);
        return activeAssignments;
    });
    t.mock.method(User, 'findAll', async (options) => {
        assert.deepEqual(options.attributes, ['id', 'role']);
        assert.equal(options.raw, true);
        return users;
    });

    const withAssignments = await listRoles();
    assert.deepEqual(withAssignments.map(({ id, assignedStaffCount }) => [
        id,
        assignedStaffCount,
    ]), [
        ['admin', 1],
        ['manager', 1],
        ['cashier', 2],
        ['employee', 0],
    ]);

    activeAssignments = activeAssignments.filter((assignment) => assignment.staffId !== 'manager-two');
    const afterUnassignment = await listRoles();
    assert.equal(afterUnassignment.find((role) => role.id === 'cashier').assignedStaffCount, 1);
    assert.equal(afterUnassignment.find((role) => role.id === 'manager').assignedStaffCount, 2);
});
