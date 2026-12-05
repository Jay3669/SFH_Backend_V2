import test from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import Branch from '../src/models/branch.model.js';
import User from '../src/models/user.model.js';
import { StaffProfile } from '../src/models/staffProfile.model.js';
import { StaffRoleAssignment } from '../src/models/staffRole.model.js';
import { listStaff } from '../src/controllers/managementController.js';

test('admin staff listing includes admins and staff across branches without password hashes', async (t) => {
    const users = [
        { id: 'admin-id', firstName: 'Admin', lastName: 'User', role: 'admin', branchId: null, isActive: true, toJSON() { return { ...this }; } },
        { id: 'manager-one', firstName: 'Manager', lastName: 'One', role: 'manager', branchId: 'branch-one', isActive: true, toJSON() { return { ...this }; } },
        { id: 'manager-two', firstName: 'Manager', lastName: 'Two', role: 'manager', branchId: 'branch-two', isActive: true, toJSON() { return { ...this }; } },
    ];
    let userQuery;
    t.mock.method(User, 'findAll', async (options) => {
        userQuery = options;
        return users;
    });
    t.mock.method(Branch, 'findAll', async () => [
        { id: 'branch-one', name: 'Branch One' },
        { id: 'branch-two', name: 'Branch Two' },
    ]);
    t.mock.method(StaffProfile, 'findAll', async () => []);
    t.mock.method(StaffRoleAssignment, 'findAll', async () => []);

    const response = {
        statusCode: undefined,
        body: undefined,
        status(statusCode) { this.statusCode = statusCode; return this; },
        json(body) { this.body = body; return this; },
    };
    await listStaff({ query: {}, user: { role: 'admin' } }, response, (error) => { throw error; });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.data.map(({ role, branchName }) => [role, branchName]), [
        ['admin', null],
        ['manager', 'Branch One'],
        ['manager', 'Branch Two'],
    ]);
    assert.equal('branchId' in userQuery.where, false);
    assert.deepEqual(userQuery.where[Op.and], [{
        role: { [Op.in]: ['admin', 'manager', 'cashier', 'employee'] },
    }]);
    assert.deepEqual(userQuery.attributes.exclude, ['passwordHash']);
});
