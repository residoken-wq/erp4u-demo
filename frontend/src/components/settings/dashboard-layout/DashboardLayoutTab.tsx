import React, { Suspense } from 'react';
import { Spin } from 'antd';

// react-grid-layout chỉ được nạp khi mở tab này (không nằm trong bundle DashboardPage).
const DashboardLayoutEditor = React.lazy(() => import('./DashboardLayoutEditor'));

const DashboardLayoutTab: React.FC = () => (
    <Suspense fallback={<Spin />}>
        <DashboardLayoutEditor />
    </Suspense>
);

export default DashboardLayoutTab;
