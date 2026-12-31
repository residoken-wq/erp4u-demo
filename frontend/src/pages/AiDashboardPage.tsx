import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { safeInternalPath } from '../utils/deepLink';
import { Card, Row, Col, Statistic, Table, Typography, Space, Button, Alert, Tag } from 'antd';
import { RobotOutlined, CheckCircleOutlined, MessageOutlined, SyncOutlined, UserOutlined } from '@ant-design/icons';
import api from '../utils/api';
import usePermission from '../hooks/usePermission';

const { Title, Text } = Typography;

const AiDashboardPage: React.FC = () => {
    const navigate = useNavigate();
    const [stats, setStats] = useState<any>(null);
    const [insights, setInsights] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [analyticsDenied, setAnalyticsDenied] = useState(false);
    const canViewUsers = usePermission('USERS', 'view');

    const fetchData = async () => {
        setLoading(true);
        setAnalyticsDenied(false);
        try {
            const results = await Promise.allSettled([
                canViewUsers ? api.get('/ai/analytics') : Promise.reject({ response: { status: 403 } }),
                api.get('/ai/proactive')
            ]);

            const [statsResult, insightsResult] = results;

            if (statsResult.status === 'fulfilled') {
                setStats(statsResult.value.data);
            } else {
                const err: any = statsResult.reason;
                if (err?.response?.status === 403) {
                    setAnalyticsDenied(true);
                }
                setStats(null);
            }

            if (insightsResult.status === 'fulfilled') {
                setInsights(Array.isArray(insightsResult.value.data) ? insightsResult.value.data : []);
            } else {
                setInsights([]);
            }
        } catch (error) {
            console.error('Failed to load AI data', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, [canViewUsers]);

    const columns = [
        { title: 'Ngày tạo', dataIndex: 'created_at', render: (val: string) => new Date(val).toLocaleString() },
        { title: 'Câu hỏi', dataIndex: 'original_question' },
        { title: 'Trả lời', dataIndex: 'original_answer', ellipsis: true },
        { title: 'Đánh giá', dataIndex: 'rating', render: (val: string) => val === 'GOOD' ? <Tag color="green">GOOD</Tag> : <Tag color="red">BAD</Tag> },
        { title: 'Góp ý', dataIndex: 'user_correction' },
    ];

    return (
        <div style={{ padding: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                <Title level={3}><RobotOutlined /> AI Assistant Dashboard</Title>
                <Button icon={<SyncOutlined />} onClick={fetchData} loading={loading}>Làm mới</Button>
            </div>

            {(!canViewUsers || analyticsDenied) && (
                <Alert
                    type="info"
                    showIcon
                    message="Khu vực thống kê phân tích AI"
                    description="Thống kê tin nhắn và lịch sử phản hồi yêu cầu quyền USERS:view để truy cập. Các gợi ý AI bên dưới vẫn hoạt động bình thường."
                    style={{ marginBottom: 24 }}
                />
            )}

            {canViewUsers && !analyticsDenied && (
                <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
                    <Col span={8}>
                        <Card>
                            <Statistic title="Tổng số tin nhắn" value={stats?.totalRequests ?? '—'} prefix={<MessageOutlined />} />
                        </Card>
                    </Col>
                    <Col span={8}>
                        <Card>
                            <Statistic title="Người dùng tương tác" value={stats?.activeUsers ?? '—'} prefix={<UserOutlined />} />
                        </Card>
                    </Col>
                    <Col span={8}>
                        <Card>
                            <Statistic title="Độ chính xác" value={stats?.recentFeedbacks?.length ? stats.accuracy : 'Chưa có đánh giá'} prefix={<CheckCircleOutlined />} valueStyle={stats?.recentFeedbacks?.length ? { color: '#3f8600' } : { color: '#8c8c8c', fontSize: 16 }} />
                        </Card>
                    </Col>
                </Row>
            )}

            <Title level={4}>Gợi ý từ AI (Proactive)</Title>
            <div style={{ marginBottom: 24 }}>
                {insights.length === 0 ? <Text type="secondary">Chưa có gợi ý nào hôm nay.</Text> : (
                    insights.map((insight, idx) => (
                        <Alert 
                            key={idx} 
                            message={insight.title} 
                            description={insight.message} 
                            type={insight.type.toLowerCase()} 
                            showIcon 
                            action={safeInternalPath(insight.actionUrl) ? <Button size="small" type="primary" onClick={() => navigate(safeInternalPath(insight.actionUrl) as string)}>Xem chi tiết</Button> : undefined}
                            style={{ marginBottom: 12 }}
                        />
                    ))
                )}
            </div>

            <Title level={4}>Lịch sử phản hồi (Feedback Loop)</Title>
            <Card>
                {canViewUsers && !analyticsDenied ? (
                    <Table 
                        dataSource={stats?.recentFeedbacks || []} 
                        columns={columns} 
                        rowKey="id" 
                        loading={loading}
                        pagination={{ pageSize: 5 }}
                    />
                ) : (
                    <Text type="secondary">Cần quyền USERS:view để xem lịch sử phản hồi AI.</Text>
                )}
            </Card>
        </div>
    );
};

export default AiDashboardPage;
