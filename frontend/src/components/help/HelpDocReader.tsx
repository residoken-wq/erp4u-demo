import React, { useState } from 'react';
import { Breadcrumb, Typography, Tag, Card, Divider, Alert, Button, Space, message, Tooltip } from 'antd';
import {
    ClockCircleOutlined,
    CalendarOutlined,
    ShareAltOutlined,
    LikeOutlined,
    DislikeOutlined,
    YoutubeOutlined,
    ArrowRightOutlined,
    RobotOutlined,
    InfoCircleOutlined,
    WarningOutlined,
    CheckCircleFilled
} from '@ant-design/icons';
import { HelpTopic } from '../../data/help/types';
import { getHelpSections } from '../../utils/helpToc';
import { Link, useNavigate } from 'react-router-dom';
import { helpArticlePath } from '../../utils/helpSearch';
import api from '../../utils/api';
import { submitHelpFeedback, type FeedbackSessionMap } from '../../utils/helpFeedback';
import { MediaViewerModal } from './MediaViewerModal';

const { Title, Paragraph, Text } = Typography;

interface HelpDocReaderProps {
    topic: HelpTopic;
    relatedTopics: HelpTopic[];
    onAskAiAboutTopic?: (topicTitle: string) => void;
}

export const HelpDocReader: React.FC<HelpDocReaderProps> = ({
    topic,
    relatedTopics,
    onAskAiAboutTopic
}) => {
    const navigate = useNavigate();
    const [isVideoOpen, setIsVideoOpen] = useState(false);
    const sections = getHelpSections(topic);
    const [sessionFeedback, setSessionFeedback] = useState<FeedbackSessionMap>({});
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleCopyLink = async () => {
        try {
            await navigator.clipboard.writeText(new URL(helpArticlePath(topic.id), window.location.origin).href);
        } catch {
            message.error('Không thể sao chép liên kết.');
            return;
        }
        message.success('Đã sao chép liên kết bài viết vào bộ nhớ tạm!');
    };

    const handleFeedback = async (type: 'LIKED' | 'DISLIKED') => {
        const kind = type === 'LIKED' ? 'up' : 'down';
        if (sessionFeedback[topic.id] || isSubmitting) {
            return;
        }
        setIsSubmitting(true);
        try {
            const res = await submitHelpFeedback(api, topic.id, kind, sessionFeedback);
            if (res.success) {
                setSessionFeedback(res.nextMap);
                if (kind === 'up') {
                    message.success('Cảm ơn bạn đã phản hồi tích cực!');
                } else {
                    message.info('Cảm ơn bạn! Chúng tôi sẽ tiếp tục cải thiện nội dung hướng dẫn này.');
                }
            } else if (res.error) {
                message.warning('Không thể gửi phản hồi lúc này. Vui lòng thử lại sau.');
            }
        } catch {
            message.warning('Không thể gửi phản hồi lúc này. Vui lòng thử lại sau.');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <article style={{ maxWidth: 960, minWidth: 0, margin: '0 auto', overflowWrap: 'anywhere' }}>
            <Breadcrumb
                style={{ marginBottom: 16 }}
                items={[
                    { title: <Link to="/help">Hướng dẫn</Link> },
                    { title: topic.categoryName },
                    { title: topic.title }
                ]}
            />
            {/* Header Metadata */}
            <div style={{ marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                    <Tag color="blue" style={{ borderRadius: 4, padding: '2px 8px', fontSize: 12 }}>
                        {topic.categoryName}
                    </Tag>
                    {topic.status === 'draft' && <Tag color="orange">Bản nháp</Tag>}
                    {topic.status === 'review' && <Tag color="blue">Đang duyệt</Tag>}
                    {topic.isNew && (
                        <Tag color="green" style={{ borderRadius: 4, padding: '2px 8px', fontSize: 12 }}>
                            Mới ra mắt
                        </Tag>
                    )}
                    {topic.tags.map(t => (
                        <Tag key={t} style={{ borderRadius: 12, background: '#f1f5f9', border: '1px solid #e2e8f0', color: '#475569' }}>
                            #{t}
                        </Tag>
                    ))}
                </div>

                <Title level={2} style={{ color: '#0f172a', fontWeight: 700, margin: '0 0 12px 0', lineHeight: 1.3 }}>
                    {topic.title}
                </Title>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, color: '#64748b', fontSize: 13, borderBottom: '1px solid #f1f5f9', paddingBottom: 16 }}>
                    <Space size="middle" wrap>
                        <span>
                            <ClockCircleOutlined style={{ marginRight: 6 }} />
                            Thời lượng đọc: <strong>{topic.estimatedReadTime}</strong>
                        </span>
                        <span>
                            <CalendarOutlined style={{ marginRight: 6 }} />
                            Cập nhật: {topic.updatedAt}
                        </span>
                    </Space>

                    <Space wrap>
                        <Tooltip title="Chia sẻ liên kết">
                            <Button size="small" icon={<ShareAltOutlined />} onClick={handleCopyLink}>
                                Chia sẻ
                            </Button>
                        </Tooltip>
                        {onAskAiAboutTopic && (
                            <Button
                                size="small"
                                type="primary"
                                icon={<RobotOutlined />}
                                onClick={() => onAskAiAboutTopic(topic.title)}
                                style={{ background: '#0284c7', borderColor: '#0284c7' }}
                            >
                                Hỏi AI về bài này
                            </Button>
                        )}
                    </Space>
                </div>
            </div>

            {/* Video Banner if topic has video */}
            {(topic.youtubeId || topic.videoUrl) && (
                <div
                    style={{
                        background: 'linear-gradient(135deg, #fef2f2 0%, #fff1f2 100%)',
                        border: '1px solid #fecdd3',
                        borderRadius: 12,
                        padding: '16px 20px',
                        marginBottom: 24,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
                        boxShadow: '0 2px 8px rgba(239, 68, 68, 0.08)',
                        transition: 'all 0.2s ease'
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                        <div
                            style={{
                                width: 48,
                                height: 48,
                                borderRadius: '50%',
                                background: '#ef4444',
                                color: '#ffffff',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: '0 4px 12px rgba(239, 68, 68, 0.4)'
                            }}
                        >
                            <YoutubeOutlined style={{ fontSize: 26 }} />
                        </div>
                        <div>
                            <div style={{ fontWeight: 700, color: '#991b1b', fontSize: 15 }}>
                                Có video hướng dẫn trực quan cho nội dung này
                            </div>
                            <div style={{ color: '#b91c1c', fontSize: 13 }}>
                                Bấm để xem clip thao tác thực tế từng bước qua YouTube Iframe
                            </div>
                        </div>
                    </div>

                    <Button
                        type="primary"
                        danger
                        onClick={() => setIsVideoOpen(true)}
                        style={{ borderRadius: 8, fontWeight: 600 }}
                    >
                        Xem Video
                    </Button>
                </div>
            )}

            {/* Summary Box */}
            <div
                style={{
                    background: '#f8fafc',
                    borderLeft: '4px solid #0284c7',
                    borderRadius: '0 8px 8px 0',
                    padding: '16px 20px',
                    marginBottom: 28,
                    fontSize: 15,
                    lineHeight: 1.7,
                    color: '#334155'
                }}
            >
                <strong>Tóm lược: </strong> {topic.summary}
            </div>

            {sections.length >= 2 && (
                <nav aria-label="Mục lục" style={{ marginBottom: 24 }}>
                    <strong>Mục lục</strong>
                    <ol>
                        {sections.map(({ step, anchor }) => (
                            <li key={anchor}><a href={`#${anchor}`}>{step.title}</a></li>
                        ))}
                    </ol>
                </nav>
            )}

            {/* Steps Content */}
            {sections.length > 0 && (
                <div style={{ marginBottom: 32 }}>
                    <Title level={3} style={{ color: '#0f172a', marginBottom: 20 }}>
                        Các bước thực hiện chi tiết
                    </Title>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                        {sections.map(({ step, anchor }, idx) => (
                            <Card
                                key={anchor}
                                style={{
                                    borderRadius: 12,
                                    border: '1px solid #e2e8f0',
                                    boxShadow: '0 1px 4px rgba(0, 0, 0, 0.03)'
                                }}
                                bodyStyle={{ padding: 'clamp(12px, 4vw, 20px)' }}
                            >
                                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                                    <div
                                        style={{
                                            width: 32,
                                            height: 32,
                                            borderRadius: '50%',
                                            background: '#e0f2fe',
                                            color: '#0284c7',
                                            fontWeight: 700,
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            flexShrink: 0,
                                            fontSize: 14
                                        }}
                                    >
                                        {idx + 1}
                                    </div>

                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <h4 id={anchor} tabIndex={-1} style={{ scrollMarginTop: 16, fontSize: 16, fontWeight: 700, color: '#0f172a', margin: '0 0 8px' }}>
                                            {step.title}
                                        </h4>

                                        <div style={{ fontSize: 14, color: '#475569', lineHeight: 1.6, marginBottom: step.tip || step.warning ? 12 : 0 }}>
                                            {typeof step.description === 'string' ? (
                                                <div style={{ whiteSpace: 'pre-line' }}>{step.description}</div>
                                            ) : (
                                                step.description
                                            )}
                                            {step.table && (
                                                <div role="region" aria-label={step.table.caption || 'Bảng quyền thao tác'}
                                                    tabIndex={0} style={{ maxWidth: '100%', overflowX: 'auto' }}>
                                                    <table style={{ minWidth: 320 }}>
                                                        {step.table.caption && <caption>{step.table.caption}</caption>}
                                                        <thead>
                                                            <tr>{step.table.columns.map((column, i) => (
                                                                <th key={i} scope="col">{column}</th>
                                                            ))}</tr>
                                                        </thead>
                                                        <tbody>
                                                            {step.table.rows.map(([label, ...cells], i) => (
                                                                <tr key={i}>
                                                                    <th scope="row">{label}</th>
                                                                    {cells.map((cell, j) => <td key={j}>{cell}</td>)}
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}
                                        </div>

                                        {step.image && (
                                            <img
                                                src={step.image}
                                                alt={`Ảnh minh họa bước ${idx + 1}: ${step.title}`}
                                                loading="lazy"
                                                style={{ display: 'block', maxWidth: '100%', height: 'auto', marginTop: 12 }}
                                            />
                                        )}

                                        {step.tip && (
                                            <Alert
                                                message={<span><strong>Mẹo thao tác:</strong> {step.tip}</span>}
                                                type="info"
                                                showIcon
                                                icon={<InfoCircleOutlined />}
                                                style={{ marginTop: 10, borderRadius: 6, fontSize: 13 }}
                                            />
                                        )}

                                        {step.warning && (
                                            <Alert
                                                message={<span><strong>Lưu ý quan trọng:</strong> {step.warning}</span>}
                                                type="warning"
                                                showIcon
                                                icon={<WarningOutlined />}
                                                style={{ marginTop: 10, borderRadius: 6, fontSize: 13 }}
                                            />
                                        )}
                                    </div>
                                </div>
                            </Card>
                        ))}
                    </div>
                </div>
            )}

            {/* Custom Content Renderer (if any) */}
            {topic.contentRenderer && (
                <div style={{ marginBottom: 32, overflowX: 'auto' }}>
                    {topic.contentRenderer()}
                </div>
            )}

            {/* Deep Link to Application */}
            {topic.deepLink && (
                <div
                    style={{
                        background: 'linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%)',
                        border: '1px solid #bfdbfe',
                        borderRadius: 12,
                        padding: '18px clamp(12px, 4vw, 24px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
                        marginBottom: 32
                    }}
                >
                    <div>
                        <div style={{ fontWeight: 700, color: '#1e40af', fontSize: 15 }}>
                            Thực hành ngay trên hệ thống ERP4U
                        </div>
                        <div style={{ color: '#2563eb', fontSize: 13 }}>
                            Mở trực tiếp phân hệ nghiệp vụ tương ứng để trải nghiệm thao tác.
                        </div>
                    </div>

                    <Button
                        type="primary"
                        icon={<ArrowRightOutlined />}
                        onClick={() => navigate(topic.deepLink!.fallbackPath ?? topic.deepLink!.path)}
                        style={{
                            background: '#2563eb',
                            borderColor: '#2563eb',
                            maxWidth: '100%',
                            height: 'auto',
                            whiteSpace: 'normal',
                            borderRadius: 8,
                            fontWeight: 600
                        }}
                    >
                        {topic.deepLink.label}
                    </Button>
                </div>
            )}

            <Divider style={{ margin: '28px 0' }} />

            {/* Helpful Feedback Section */}
            {(() => {
                const currentFeedback = sessionFeedback[topic.id] || null;
                const isAlreadySubmitted = Boolean(currentFeedback);
                return (
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
                            background: '#f8fafc',
                            padding: '16px 20px',
                            borderRadius: 10,
                            border: '1px solid #f1f5f9'
                        }}
                    >
                        <div>
                            <span style={{ fontWeight: 600, color: '#334155', fontSize: 14 }}>
                                {isAlreadySubmitted
                                    ? 'Bạn đã gửi phản hồi cho bài viết này. Cảm ơn ý kiến của bạn!'
                                    : 'Tài liệu này có giải đáp được thắc mắc của bạn không?'}
                            </span>
                        </div>

                        <Space wrap>
                            <Button
                                icon={<LikeOutlined />}
                                type={currentFeedback === 'up' ? 'primary' : 'default'}
                                disabled={isAlreadySubmitted || isSubmitting}
                                loading={isSubmitting && !isAlreadySubmitted}
                                onClick={() => handleFeedback('LIKED')}
                                style={{ borderRadius: 6 }}
                            >
                                Hữu ích
                            </Button>
                            <Button
                                icon={<DislikeOutlined />}
                                type={currentFeedback === 'down' ? 'primary' : 'default'}
                                danger={currentFeedback === 'down'}
                                disabled={isAlreadySubmitted || isSubmitting}
                                onClick={() => handleFeedback('DISLIKED')}
                                style={{ borderRadius: 6 }}
                            >
                                Cần bổ sung
                            </Button>
                        </Space>
                    </div>
                );
            })()}

            {relatedTopics.length > 0 && (
                <section aria-labelledby="help-related-title">
                    <Title level={3} id="help-related-title">Bài liên quan</Title>
                    <ul>
                        {relatedTopics.map(related => (
                            <li key={related.id}><Link to={helpArticlePath(related.id)}>{related.title}</Link></li>
                        ))}
                    </ul>
                </section>
            )}

            {/* Video Modal Player */}
            {(topic.youtubeId || topic.videoUrl) && (
                <MediaViewerModal
                    open={isVideoOpen}
                    onClose={() => setIsVideoOpen(false)}
                    title={topic.title}
                    description={topic.summary}
                    youtubeId={topic.youtubeId}
                    videoUrl={topic.videoUrl}
                    deepLink={topic.deepLink}
                />
            )}
        </article>
    );
};
