import React, { useEffect, useState } from 'react';
import { Row, Col, Card, Statistic, Button, Typography, Tag, List, Avatar, Empty, Tooltip, Badge, Spin } from 'antd';
import {
    ShoppingCartOutlined, DropboxOutlined, DollarOutlined,
    ClockCircleOutlined, UserOutlined, ShopOutlined, CheckCircleOutlined,
    AlertOutlined, PlusOutlined, ExperimentOutlined, FileTextOutlined,
    CheckSquareOutlined, RightOutlined, FireOutlined,
    PhoneOutlined, MessageOutlined, IdcardOutlined, BankOutlined
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import api from '../utils/api';
import AlertsSummaryWidget from '../components/dashboard/AlertsSummaryWidget';
import { useDashboardData } from './dashboardData';

dayjs.extend(relativeTime);

const { Title, Text } = Typography;

// --- HELPER: Priority Color ---
const getPriorityColor = (priority: string) => {
    switch (priority?.toUpperCase()) {
        case 'HIGH': return '#ff4d4f';
        case 'MEDIUM': return '#faad14';
        default: return '#52c41a';
    }
};

const getStatusTag = (status: string) => {
    const map: any = {
        'TODO': { color: 'default', text: 'Chờ làm' },
        'IN_PROGRESS': { color: 'processing', text: 'Đang làm' },
        'DONE': { color: 'success', text: 'Hoàn thành' }
    };
    const s = map[status] || { color: 'default', text: status };
    return <Tag color={s.color}>{s.text}</Tag>;
};

// --- QUICK WIDGETS ---
export const QuickAction: React.FC<{ title: string, icon: any, color: string, onClick: () => void }> = ({ title, icon, color, onClick }) => (
    <Card
        hoverable
        style={{
            textAlign: 'center',
            height: '100%',
            borderRadius: 12,
            border: 'none',
            background: `linear-gradient(135deg, ${color}15, ${color}05)`
        }}
        bodyStyle={{ padding: 16 }}
        onClick={onClick}
    >
        <div style={{
            width: 48,
            height: 48,
            borderRadius: 12,
            background: `linear-gradient(135deg, ${color}, ${color}99)`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 12px',
            fontSize: 22,
            color: 'white'
        }}>
            {icon}
        </div>
        <div style={{ fontWeight: 600, fontSize: 13 }}>{title}</div>
    </Card>
);


export const TaskCard = ({ task }: { task: any }) => {
    const navigate = useNavigate();
    return (
    <div
        style={{
            padding: '12px 16px',
            background: '#fafafa',
            borderRadius: 10,
            marginBottom: 10,
            borderLeft: `4px solid ${getPriorityColor(task.priority)}`,
            cursor: 'pointer',
            transition: 'all 0.2s'
        }}
        onClick={() => navigate('/tasks')}
    >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text strong style={{ fontSize: 14 }}>{task.title}</Text>
            {getStatusTag(task.status)}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
                <ClockCircleOutlined /> {task.due_date ? dayjs(task.due_date).format('DD/MM') : 'Không hạn'}
            </Text>
            {task.sales_order && (
                <Tag color="blue" style={{ fontSize: 11 }}>#{task.sales_order.order_code}</Tag>
            )}
        </div>
    </div>
);
};

export const LeadCard = ({ lead }: { lead: any }) => {
    const { openLead } = useDashboardData();
    return (
    <div
        style={{
            padding: '12px 16px',
            background: 'linear-gradient(135deg, #fff7e6, #fffbe6)',
            borderRadius: 10,
            marginBottom: 10,
            cursor: 'pointer',
            transition: 'all 0.2s',
            border: '1px solid #ffe58f',
            minWidth: 0,
            maxWidth: '100%',
            overflow: 'hidden',
        }}
        onClick={() => openLead(lead.id)}
    >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                <Avatar style={{ background: 'linear-gradient(135deg, #fa8c16, #faad14)', flexShrink: 0 }} icon={<UserOutlined />} />
                <div style={{ minWidth: 0, flex: 1 }}>
                    <Text
                        strong
                        style={{
                            fontSize: 14,
                            display: 'block',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {lead.name}
                    </Text>
                    <div
                        style={{
                            fontSize: 11,
                            color: '#999',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {lead.contacts?.[0]?.full_name || lead.phone || 'Chưa có liên hệ'}
                    </div>
                </div>
            </div>
            <Tag color="orange" style={{ margin: 0, flexShrink: 0 }}>Tiềm năng</Tag>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {lead.phone && (
                <Tooltip title="Gọi điện">
                    <Button size="small" type="text" icon={<PhoneOutlined />} style={{ fontSize: 11 }}>
                        ***{lead.phone.slice(-3)}
                    </Button>
                </Tooltip>
            )}
            <Tooltip title="Chăm sóc">
                <Button size="small" type="text" icon={<MessageOutlined />} style={{ fontSize: 11 }}>
                    Liên hệ
                </Button>
            </Tooltip>
        </div>
    </div>
);
};
