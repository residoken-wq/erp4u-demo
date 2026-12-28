import React, { useState, useEffect, useRef } from 'react';
import { pendingRequest } from '../../utils/pendingRequest';
import SafeHtml from './SafeHtml';
import { Alert, Button, Modal, List, Typography, Tag, Space, Badge } from 'antd';
import { NotificationOutlined, CheckOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import { brandColors } from '../../theme/brand';

const { Title, Paragraph } = Typography;

interface Announcement {
    id: number;
    title: string;
    content: string;
    type: 'INFO' | 'WARNING' | 'IMPORTANT';
    priority: 'LOW' | 'NORMAL' | 'HIGH';
    is_pinned: boolean;
    is_read: boolean;
    created_at: string;
}

const TYPE_COLORS: Record<string, 'info' | 'warning' | 'error'> = {
    INFO: 'info',
    WARNING: 'warning',
    IMPORTANT: 'error'
};

const TYPE_LABELS: Record<string, string> = {
    INFO: 'Thông tin',
    WARNING: 'Cảnh báo',
    IMPORTANT: 'Quan trọng'
};

const getAnnouncements = pendingRequest(
    () => api.get('/announcements/user/active'),
    () => localStorage.getItem('token'),
);

const AnnouncementBanner: React.FC = () => {
    const [announcements, setAnnouncements] = useState<Announcement[]>([]);
    const [modalOpen, setModalOpen] = useState(false);
    const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
    const [unreadCount, setUnreadCount] = useState(0);

    const revision = useRef(0);
    const loadAnnouncements = async (refresh = false) => {
        const request = ++revision.current;
        try {
            const annRes = await getAnnouncements(refresh).catch(() => ({ data: [] }));
            if (request !== revision.current) return;
            const normalAnnouncements = Array.isArray(annRes.data) ? annRes.data : [];
            setAnnouncements(normalAnnouncements);
            setUnreadCount(normalAnnouncements.filter((a: any) => !a.is_read).length);
        } catch (e) {
            console.error('Không thể tải thông báo:', e);
        }
    };

    useEffect(() => {
        loadAnnouncements();
        let missed = false;
        const poll = () => {
            missed = document.visibilityState === 'hidden';
            if (!missed) void loadAnnouncements();
        };
        const catchUp = () => {
            if (missed && document.visibilityState === 'visible') poll();
        };
        const interval = setInterval(poll, 5 * 60 * 1000);
        document.addEventListener('visibilitychange', catchUp);
        return () => {
            revision.current++;
            clearInterval(interval);
            document.removeEventListener('visibilitychange', catchUp);
        };
    }, []);

    const handleMarkAsRead = async (id: number | string) => {
        try {
            await api.post(`/announcements/${id}/read`);
            loadAnnouncements(true);
        } catch (e) {
            console.error('Không thể đánh dấu đã đọc:', e);
        }
    };

    const handleMarkAllAsRead = async () => {
        try {
            await api.post('/announcements/user/read-all');
            loadAnnouncements(true);
        } catch (e) {
            console.error('Không thể đánh dấu tất cả đã đọc:', e);
        }
    };

    const openDetail = (announcement: Announcement) => {
        setSelectedAnnouncement(announcement);
        setModalOpen(true);
        if (!announcement.is_read) {
            handleMarkAsRead(announcement.id);
        }
    };

    // Hiển thị thông báo ghim ở đầu
    const pinnedImportant = announcements.filter(a => a.is_pinned);

    if (announcements.length === 0) return null;

    return (
        <>
            {/* Danh sách thông báo ghim */}
            {pinnedImportant.map(a => (
                <Alert
                    key={a.id}
                    message={a.title}
                    description={
                        <SafeHtml
                            as="span"
                            html={a.content.substring(0, 150) + '...'}
                            style={{ cursor: 'pointer' }}
                            onClick={() => openDetail(a)}
                        />
                    }
                    type={TYPE_COLORS[a.type]}
                    showIcon
                    style={{ marginBottom: 8 }}
                    action={
                        <Button size="small" onClick={() => openDetail(a)}>
                            Xem chi tiết
                        </Button>
                    }
                />
            ))}

            {/* Nút chuông thông báo nổi */}
            {unreadCount > 0 && (
                <div
                    style={{
                        position: 'fixed',
                        bottom: 80,
                        right: 24,
                        zIndex: 1000
                    }}
                >
                    <Badge count={unreadCount}>
                        <Button
                            type="primary"
                            shape="circle"
                            size="large"
                            icon={<NotificationOutlined />}
                            onClick={() => {
                                setSelectedAnnouncement(null);
                                setModalOpen(true);
                            }}
                            style={{
                                width: 56,
                                height: 56,
                                backgroundColor: brandColors.navy,
                                boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
                            }}
                        />
                    </Badge>
                </div>
            )}

            {/* Modal xem chi tiết thông báo */}
            <Modal
                title={
                    selectedAnnouncement
                        ? selectedAnnouncement.title
                        : <><NotificationOutlined /> Thông báo ({unreadCount} chưa đọc)</>
                }
                open={modalOpen}
                onCancel={() => setModalOpen(false)}
                footer={selectedAnnouncement ? null : [
                    <Button key="read-all" onClick={handleMarkAllAsRead} icon={<CheckOutlined />}>
                        Đánh dấu tất cả đã đọc
                    </Button>,
                    <Button key="close" onClick={() => setModalOpen(false)}>
                        Đóng
                    </Button>
                ]}
                width={600}
            >
                {selectedAnnouncement ? (
                    <div>
                        <Space style={{ marginBottom: 12 }}>
                            <Tag color={TYPE_COLORS[selectedAnnouncement.type] === 'error' ? 'red' : TYPE_COLORS[selectedAnnouncement.type]}>
                                {TYPE_LABELS[selectedAnnouncement.type]}
                            </Tag>
                            <span style={{ color: '#999' }}>
                                {dayjs(selectedAnnouncement.created_at).format('DD/MM/YYYY HH:mm')}
                            </span>
                        </Space>
                        <SafeHtml
                            html={selectedAnnouncement.content}
                            style={{ lineHeight: 1.8 }}
                        />
                    </div>
                ) : (
                    <List
                        dataSource={announcements}
                        renderItem={(item) => (
                            <List.Item
                                style={{
                                    backgroundColor: item.is_read ? 'transparent' : '#f6ffed',
                                    cursor: 'pointer',
                                    padding: 12,
                                    borderRadius: 6,
                                    marginBottom: 4
                                }}
                                onClick={() => openDetail(item)}
                            >
                                <List.Item.Meta
                                    title={
                                        <Space>
                                            {!item.is_read && <Badge status="processing" />}
                                            <span style={{ fontWeight: item.is_read ? 400 : 600 }}>
                                                {item.title}
                                            </span>
                                            <Tag color={TYPE_COLORS[item.type] === 'error' ? 'red' : TYPE_COLORS[item.type]} style={{ fontSize: 10 }}>
                                                {TYPE_LABELS[item.type]}
                                            </Tag>
                                        </Space>
                                    }
                                    description={
                                        <span style={{ color: '#999', fontSize: 12 }}>
                                            {dayjs(item.created_at).format('DD/MM/YYYY HH:mm')}
                                        </span>
                                    }
                                />
                            </List.Item>
                        )}
                    />
                )}
            </Modal>
        </>
    );
};

export default AnnouncementBanner;
