import { DataTypes } from 'sequelize';
import { schema, sequelize } from '../config/db.js';
import Branch from './branch.model.js';
import User from './user.model.js';

const StaffAttendanceRecord = sequelize.define('StaffAttendanceRecord', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    branchId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'branch_id',
        references: { model: Branch, key: 'id' },
        onDelete: 'RESTRICT',
    },
    staffId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'staff_id',
        references: { model: User, key: 'id' },
        onDelete: 'RESTRICT',
    },
    attendanceDate: { type: DataTypes.DATEONLY, allowNull: false, field: 'attendance_date' },
    status: {
        type: DataTypes.STRING(20),
        allowNull: false,
        validate: { isIn: [['present', 'absent', 'half_day', 'leave']] },
    },
    recordedBy: {
        type: DataTypes.UUID,
        allowNull: true,
        field: 'recorded_by',
        references: { model: User, key: 'id' },
        onDelete: 'SET NULL',
    },
}, {
    schema,
    tableName: 'staff_attendance_records',
    freezeTableName: true,
    timestamps: true,
    indexes: [{
        name: 'staff_attendance_branch_staff_date_unique',
        unique: true,
        fields: ['branch_id', 'staff_id', 'attendance_date'],
    }],
});

export default StaffAttendanceRecord;
