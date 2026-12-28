import React, { useState, useEffect } from 'react';
import { Tabs, Card, DatePicker, Select, Space } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { toVnDateString } from '../utils/dateUtils';
import {
    UserOutlined, ClockCircleOutlined, CalendarOutlined, GiftOutlined,
    DollarOutlined, ReadOutlined, TeamOutlined, ScheduleOutlined
} from '@ant-design/icons';
import usePermission from '../hooks/usePermission';
import api from '../utils/api';

// Import HR Components
import EmployeesTab from '../components/hr/EmployeesTab';
import AttendanceTab from '../components/hr/AttendanceTab';
import LeaveTab from '../components/hr/LeaveTab';
import AssetsTab from '../components/hr/AssetsTab';
import PayslipTab from '../components/hr/PayslipTab';
import TrainingTab from '../components/hr/TrainingTab';
import ShiftsTab from '../components/hr/ShiftsTab';
import RecruitmentTab from '../components/hr/RecruitmentTab';
import Review360Tab from '../components/hr/Review360Tab';

const { TabPane } = Tabs;

const currentMonth = () => dayjs(toVnDateString(new Date())).startOf('month');
const period = (date: Dayjs) => ({ month: date.month() + 1, year: date.year() });

interface LimitedList {
    items: any[];
    total: number;
    truncated: boolean;
    locked_leave_ids?: number[];
}

function listNotice(page?: LimitedList) {
    return page?.truncated && <p role="status">Đang hiện {page.items.length}/{page.total}</p>;
}

// Ignore late responses after switching periods, tabs or refreshing after a mutation.
function useTabList<T>(enabled: boolean, load: () => Promise<T>, filters: unknown[]) {
    const [data, setData] = useState<T>();
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        if (!enabled) return;
        let active = true;
        setData(undefined);
        load().then(result => { if (active) setData(result); }).catch(console.error);
        return () => { active = false; };
    }, [enabled, revision, ...filters]);
    return [data, () => setRevision(value => value + 1)] as const;
}

const HRPage: React.FC = () => {
    const canViewPayroll = usePermission('HR_SENSITIVE', 'view');
    const [activeTab, setActiveTab] = useState('employees');

    // Shared data states
    const [employees, setEmployees] = useState<any[]>([]);
    const [users, setUsers] = useState<any[]>([]);
    const [shifts, setShifts] = useState<any[]>([]);
    const [attendanceMonth, setAttendanceMonth] = useState(currentMonth);
    const [payRange, setPayRange] = useState<[Dayjs, Dayjs]>(() => [currentMonth(), currentMonth()]);
    const [leaveYear, setLeaveYear] = useState<number>();
    const [leaveStatus, setLeaveStatus] = useState<string>();
    const [attendances, loadAttendances] = useTabList<any[]>(activeTab === 'attendance', async () =>
        (await api.get('/hr/attendances', { params: period(attendanceMonth) })).data, [attendanceMonth]);
    const [leaves, loadLeaves] = useTabList<LimitedList>(activeTab === 'leave', async () =>
        (await api.get('/hr/leaves', { params: { limit_mode: '1', year: leaveYear, status: leaveStatus } })).data,
        [leaveYear, leaveStatus, canViewPayroll]);
    const [assets, loadAssets] = useTabList<LimitedList>(activeTab === 'assets', async () =>
        (await api.get('/hr/assets?limit_mode=1')).data, []);
    const [trainings, loadTrainings] = useTabList<LimitedList>(activeTab === 'training', async () =>
        (await api.get('/hr/trainings?limit_mode=1')).data, []);
    const [payslips, loadPayslips] = useTabList<any[]>(canViewPayroll && activeTab === 'payslip', async () =>
        (await api.get('/hr/payslips', { params: {
            from_period: payRange[0].format('YYYY-MM'), to_period: payRange[1].format('YYYY-MM'),
        } })).data, [payRange[0].valueOf(), payRange[1].valueOf()]);
    const [attendanceLocks] = useTabList<any[]>(canViewPayroll && activeTab === 'attendance', async () => {
        // Check-out always applies to today, including while browsing an older month.
        const today = currentMonth();
        const months = today.isSame(attendanceMonth, 'month') ? [today] : [today, attendanceMonth];
        const responses = await Promise.all(months.map(date => api.get('/hr/payslips', { params: period(date) })));
        return responses.flatMap(response => response.data);
    }, [attendanceMonth]);

    // Load core data on mount
    useEffect(() => {
        loadEmployees();
        loadUsers();
        loadShifts();
    }, []);

    const loadEmployees = async () => {
        try {
            const res = await api.get('/hr/employees');
            setEmployees(res.data);
        } catch (e) { console.error(e); }
    };

    const loadUsers = async () => {
        try {
            const res = await api.get('/lookups/users').catch(() => ({ data: [] }));
            setUsers(res.data);
        } catch (e) { console.error(e); }
    };

    const loadShifts = async () => {
        try {
            const res = await api.get('/hr/shifts');
            setShifts(res.data);
        } catch (e) { console.error(e); }
    };

    return (
        <div style={{ padding: '12px 8px' }}>
            <Card
                title={<><TeamOutlined /> Quản Lý Nhân Sự</>}
                size="small"
                bodyStyle={{ padding: '8px 0' }}
            >
                <Tabs
                    activeKey={activeTab}
                    onChange={setActiveTab}
                    tabPosition="top"
                    size="small"
                    style={{ overflow: 'auto' }}
                    tabBarStyle={{ marginBottom: 8, paddingLeft: 8 }}
                >
                    <TabPane tab={<><UserOutlined /> <span className="hide-mobile">Nhân viên</span></>} key="employees">
                        <EmployeesTab employees={employees} users={users} shifts={shifts} onRefresh={loadEmployees} />
                    </TabPane>

                    <TabPane tab={<><ClockCircleOutlined /> <span className="hide-mobile">Chấm công</span></>} key="attendance">
                        <DatePicker picker="month" format="MM/YYYY" allowClear={false} value={attendanceMonth}
                        aria-label="Tháng chấm công" style={{ marginBottom: 16 }}
                        onChange={date => date && setAttendanceMonth(date.startOf('month'))} />
                    <AttendanceTab month={attendanceMonth} onMonthChange={setAttendanceMonth}
                        employees={employees} attendances={attendances ?? []} payslips={canViewPayroll ? attendanceLocks ?? [] : []} onRefresh={loadAttendances} />
                    </TabPane>

                    <TabPane tab={<><CalendarOutlined /> <span className="hide-mobile">Nghỉ phép</span></>} key="leave">
                        <Space wrap style={{ marginBottom: 16 }}>
                        <DatePicker picker="year" placeholder="Tất cả năm" onChange={date => setLeaveYear(date?.year())} />
                        <Select allowClear placeholder="Tất cả trạng thái" style={{ width: 180 }} onChange={setLeaveStatus}
                            options={[
                                { value: 'PENDING', label: 'Chờ duyệt' },
                                { value: 'APPROVED', label: 'Đã duyệt' },
                                { value: 'REJECTED', label: 'Từ chối' },
                            ]} />
                    </Space>
                    {listNotice(leaves)}
                    <LeaveTab employees={employees} leaves={leaves?.items ?? []} lockedIds={new Set(leaves?.locked_leave_ids)} onRefresh={loadLeaves} />
                    </TabPane>

                    <TabPane tab={<><GiftOutlined /> <span className="hide-mobile">Tài sản</span></>} key="assets">
                        {listNotice(assets)}
                    <AssetsTab employees={employees} assets={assets?.items ?? []} onRefresh={loadAssets} />
                    </TabPane>

                    {canViewPayroll && <TabPane tab={<><DollarOutlined /> <span className="hide-mobile">Lương</span></>} key="payslip">
                        <DatePicker.RangePicker picker="month" format="MM/YYYY" allowClear={false} value={payRange}
                        placeholder={['Từ tháng', 'Đến tháng']} aria-label="Kỳ lương" style={{ marginBottom: 16 }}
                        onChange={dates => {
                            if (dates?.[0] && dates[1]) setPayRange([dates[0].startOf('month'), dates[1].startOf('month')]);
                        }} />
                    <PayslipTab employees={employees} payslips={payslips ?? []} onRefresh={loadPayslips} />
                    </TabPane>}

                    <TabPane tab={<><ReadOutlined /> <span className="hide-mobile">Đào tạo</span></>} key="training">
                        {listNotice(trainings)}
                    <TrainingTab employees={employees} trainings={trainings?.items ?? []} onRefresh={loadTrainings} />
                    </TabPane>

                    <TabPane tab={<><ScheduleOutlined /> <span className="hide-mobile">Ca</span></>} key="shifts">
                        <ShiftsTab shifts={shifts} onRefresh={loadShifts} />
                    </TabPane>

                    <TabPane tab={<><UserOutlined /> <span className="hide-mobile">Tuyển Dụng</span></>} key="recruitment">
                        <RecruitmentTab />
                    </TabPane>

                    <TabPane tab={<><TeamOutlined /> <span className="hide-mobile">Đánh giá 360</span></>} key="review360">
                        <Review360Tab employees={employees} />
                    </TabPane>
                </Tabs>
            </Card>
            <style>{`
                @media (max-width: 768px) {
                    .hide-mobile { display: none; }
                    .ant-table { font-size: 12px !important; }
                    .ant-modal { max-width: 95vw !important; margin: 8px auto !important; }
                    .ant-modal-body { padding: 12px !important; }
                    .ant-form-item { margin-bottom: 12px !important; }
                }
            `}</style>
        </div>
    );
};

export default HRPage;
