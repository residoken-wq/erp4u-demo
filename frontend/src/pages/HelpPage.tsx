import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert, Spin, Layout, Tabs, Typography, Tag, Card, Row, Col, Input, Button, Breadcrumb, Badge, Empty } from 'antd';
import {
    BookOutlined,
    VideoCameraOutlined,
    RocketOutlined,
    RobotOutlined,
    SearchOutlined,
    ShopOutlined,
    ExperimentOutlined,
    PrinterOutlined,
    ContainerOutlined,
    DollarOutlined,
    TeamOutlined,
    ThunderboltOutlined,
    FireOutlined,
    PlayCircleOutlined,
    AppstoreOutlined
} from '@ant-design/icons';
import { HelpHeaderHero } from '../components/help/HelpHeaderHero';
import { KnowledgeMediaCenter } from '../components/help/KnowledgeMediaCenter';
import { HelpDocReader } from '../components/help/HelpDocReader';
import { WhatsNewChangelog } from '../components/help/WhatsNewChangelog';
import { HelpAiAssistant } from '../components/help/HelpAiAssistant';
import { ROLE_FILTERS } from '../data/help/helpTopicsData';
import type { RoleCategory } from '../data/help/types';
import { useEntitlements } from '../hooks/useEntitlements';
import { useHelpContent } from '../hooks/useHelpContent';
import { setupTab } from '../components/help/setupSteps';
import SetupChecklist from '../components/help/SetupChecklist';
import usePermission from '../hooks/usePermission';
import type { UserWithPermissions } from '../utils/permissions';
import { getHelpArticleRequest, getRelatedHelpTopics, helpArticlePath, resolveHelpTopic, searchHelpTopics, searchKnowledgeMedia, type HelpSearchContext } from '../utils/helpSearch';
import { getHelpSectionAnchor } from '../utils/helpToc';
const { Title, Paragraph, Text } = Typography;

const HelpPage: React.FC<{ user?: UserWithPermissions | null }> = ({ user }) => {
    const navigate = useNavigate();
    const location = useLocation();
    const { articleId } = useParams();
    const { isEnabled, loading } = useEntitlements();
    const { topics: helpTopics, videos: helpVideos, loading: helpLoading } = useHelpContent(true);
    const ctx = useMemo<HelpSearchContext>(() => ({
        isPackageEnabled: pkg => !loading && isEnabled(pkg),
        user
    }), [isEnabled, loading, user]);
    const { canView, canUpdate } = usePermission('SYSTEM');
    const showSetup = !loading && (canView || canUpdate);
    const [activeTab, setActiveTab] = useState('docs');
    const [selectedCategory, setSelectedCategory] = useState<RoleCategory>('ALL');
    const [searchTerm, setSearchTerm] = useState<string>('');
    const [aiInitialQuestion, setAiInitialQuestion] = useState<string | undefined>(undefined);

    const visibleTopics = useMemo(() => searchHelpTopics(helpTopics, '', ctx), [helpTopics, ctx]);
    const canSelectVideoTopic = useCallback(
        (id: string) => !!resolveHelpTopic(helpTopics, id, ctx),
        [helpTopics, ctx],
    );
    const visibleVideos = useMemo(
        () => searchKnowledgeMedia(helpVideos, '', 'ALL', canSelectVideoTopic),
        [helpVideos, canSelectVideoTopic],
    );
    const filteredTopics = useMemo(() => searchHelpTopics(visibleTopics, searchTerm, ctx)
        .filter(topic => selectedCategory === 'ALL' || topic.category === selectedCategory),
    [visibleTopics, searchTerm, selectedCategory, ctx]);

    const { requestedId, topic: linkedTopic, redirect } = getHelpArticleRequest(
        helpTopics, articleId, location.search, location.hash, ctx
    );
    const currentTopic = linkedTopic ?? visibleTopics[0];

    useEffect(() => {
        setActiveTab(setupTab(location.search, showSetup && requestedId === null));
    }, [requestedId, location.key, location.search, showSetup]);

    const handleSelectTopic = (id: string) => {
        const topic = resolveHelpTopic(helpTopics, id, ctx);
        setActiveTab('docs');
        navigate(topic ? helpArticlePath(topic.id) : '/help', { state: { articleUnavailable: !topic } });
    };

    useEffect(() => {
        if (helpLoading || !linkedTopic || redirect || activeTab !== 'docs') return;
        if (!location.hash) {
            window.scrollTo({ top: 0 });
            return;
        }
        const anchor = getHelpSectionAnchor(linkedTopic, location.hash);
        if (anchor) document.getElementById(anchor)?.scrollIntoView();
    }, [helpLoading, linkedTopic, redirect, location.hash, activeTab]);

    // Handle asking AI about a specific topic
    const handleAskAi = (topicTitle: string) => {
        setAiInitialQuestion(topicTitle);
        setActiveTab('ai');
    };

    const handleSelectKeyword = (keyword: string) => {
        setSearchTerm(keyword);
    };

    if (helpLoading) return <Spin />;
    if (requestedId !== null && !linkedTopic) {
        if (loading) return <Spin />;
        return <Navigate replace to="/help" state={{ articleUnavailable: true }} />;
    }
    if (redirect) {
        return <Navigate replace to={redirect} />;
    }

    return (
        <div style={{ background: '#f8fafc', minHeight: '100vh', padding: '16px clamp(8px, 4vw, 24px) 40px', overflowWrap: 'anywhere' }}>
            {/* Top Breadcrumb */}
            <Breadcrumb
                style={{ marginBottom: 16 }}
                items={[
                    { title: <a href="/">Trang chủ</a> },
                    { title: 'Trung Tâm Tri Thức & Hướng Dẫn' },
                    {
                        title:
                            activeTab === 'docs'
                                ? 'Tài Liệu Hướng Dẫn'
                                : activeTab === 'knowledge'
                                ? 'Thư Viện Trực Quan (Video)'
                                : activeTab === 'changelog'
                                ? 'Tính Năng Mới'
                                : 'Trợ Lý AI Help Copilot'
                    }
                ]}
            />

            {location.state?.articleUnavailable && (
                <Alert type="info" showIcon message="Không tìm thấy bài hướng dẫn." style={{ marginBottom: 16 }} />
            )}

            {/* Hero Banner with Instant Search */}
            <HelpHeaderHero
                searchTerm={searchTerm}
                onSearchChange={setSearchTerm}
                onSelectKeyword={handleSelectKeyword}
                totalDocs={visibleTopics.length}
                totalVideos={visibleVideos.length}
                onOpenAiAssistant={() => setActiveTab('ai')}
            />

            {/* Main Navigation Tabs */}
            <div style={{ marginBottom: 20 }}>
                <Tabs
                    activeKey={activeTab}
                    onChange={setActiveTab}
                    size="large"
                    tabBarStyle={{
                        background: '#ffffff',
                        padding: '6px 20px 0',
                        borderRadius: 12,
                        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)',
                        marginBottom: 20
                    }}
                    items={[
                        ...(showSetup ? [{ key: 'setup', label: 'Bắt đầu' }] : []),
                        {
                            key: 'docs',
                            label: (
                                <span style={{ fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <BookOutlined style={{ fontSize: 18, color: '#0284c7' }} />
                                    Tài Liệu Hướng Dẫn (Docs & SOP)
                                </span>
                            )
                        },
                        {
                            key: 'knowledge',
                            label: (
                                <span style={{ fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <PlayCircleOutlined style={{ fontSize: 18, color: '#ef4444' }} />
                                    Knowledge Hub (Video & Hình Ảnh)
                                    <Badge count="Hot" style={{ backgroundColor: '#ef4444' }} />
                                </span>
                            )
                        },
                        {
                            key: 'changelog',
                            label: (
                                <span style={{ fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <RocketOutlined style={{ fontSize: 18, color: '#16a34a' }} />
                                    Tính Năng Mới & Bản Phát Hành
                                    <Badge count="Mới" style={{ backgroundColor: '#16a34a' }} />
                                </span>
                            )
                        },
                        {
                            key: 'ai',
                            label: (
                                <span style={{ fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <RobotOutlined style={{ fontSize: 18, color: '#8b5cf6' }} />
                                    Trợ Lý AI Help Copilot
                                </span>
                            )
                        }
                    ]}
                />
            </div>

            {activeTab === 'setup' && showSetup && <SetupChecklist user={user} canUpdate={canUpdate} />}

            {/* TAB CONTENT 1: DOCUMENTATION & SOPS */}
            {activeTab === 'docs' && (
                <Layout style={{ background: 'transparent' }}>
                    <Row gutter={[24, 24]}>
                        {/* Left Sidebar: Topics Catalog */}
                        <Col xs={24} lg={8} xl={7}>
                            <Card
                                title={
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontWeight: 700, fontSize: 15, color: '#0f172a' }}>
                                            Danh Mục Hướng Dẫn
                                        </span>
                                        <Tag color="blue" style={{ borderRadius: 10 }}>
                                            {filteredTopics.length} bài
                                        </Tag>
                                    </div>
                                }
                                style={{
                                    borderRadius: 14,
                                    border: '1px solid #e2e8f0',
                                    boxShadow: '0 2px 10px rgba(0, 0, 0, 0.03)',
                                    position: 'sticky',
                                    top: 20
                                }}
                                bodyStyle={{ padding: 12 }}
                            >
                                {/* Role Filter Chips */}
                                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12, paddingBottom: 10, borderBottom: '1px solid #f1f5f9' }}>
                                    {ROLE_FILTERS.map(rf => (
                                        <button
                                            key={rf.key}
                                            type="button"
                                            aria-pressed={selectedCategory === rf.key}
                                            onClick={() => setSelectedCategory(rf.key as RoleCategory)}
                                            style={{
                                                cursor: 'pointer',
                                                padding: '3px 8px',
                                                borderRadius: 10,
                                                fontSize: 11,
                                                fontWeight: selectedCategory === rf.key ? 700 : 400,
                                                background: selectedCategory === rf.key ? '#0369a1' : '#f8fafc',
                                                color: selectedCategory === rf.key ? '#ffffff' : '#475569',
                                                border: '1px solid ' + (selectedCategory === rf.key ? '#0369a1' : '#e2e8f0')
                                            }}
                                        >
                                            {rf.label}
                                        </button>
                                    ))}
                                </div>

                                {/* List of topics */}
                                <div style={{ maxHeight: 'calc(100vh - 280px)', overflowY: 'auto', paddingRight: 4 }}>
                                    {filteredTopics.length === 0 ? (
                                        <Empty description="Không có bài viết phù hợp" style={{ padding: '20px 0' }} />
                                    ) : (
                                        filteredTopics.map(topic => {
                                            const isSelected = topic.id === currentTopic?.id;
                                            return (
                                                <Link
                                                    key={topic.id}
                                                    to={helpArticlePath(topic.id)}
                                                    aria-current={isSelected ? 'page' : undefined}
                                                    style={{
                                                        padding: '10px 12px',
                                                        borderRadius: 10,
                                                        marginBottom: 6,
                                                        cursor: 'pointer',
                                                        background: isSelected ? '#eff6ff' : '#ffffff',
                                                        border: isSelected ? '1px solid #93c5fd' : '1px solid #f1f5f9',
                                                        transition: 'all 0.2s ease',
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        gap: 4
                                                    }}
                                                    onMouseEnter={e => {
                                                        if (!isSelected) e.currentTarget.style.background = '#f8fafc';
                                                    }}
                                                    onMouseLeave={e => {
                                                        if (!isSelected) e.currentTarget.style.background = '#ffffff';
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                            {topic.isNew && (
                                                                <span style={{ fontSize: 9, background: '#10b981', color: '#fff', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>
                                                                    MỚI
                                                                </span>
                                                            )}
                                                            <span
                                                                style={{
                                                                    fontSize: 13,
                                                                    fontWeight: isSelected ? 700 : 500,
                                                                    color: isSelected ? '#1d4ed8' : '#1e293b',
                                                                    lineHeight: 1.4
                                                                }}
                                                            >
                                                                {topic.title}
                                                            </span>
                                                        </div>
                                                        {(topic.youtubeId || topic.videoUrl) && (
                                                            <PlayCircleOutlined style={{ color: '#ef4444', fontSize: 14, flexShrink: 0 }} title="Có video hướng dẫn" />
                                                        )}
                                                    </div>

                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11, color: '#94a3b8' }}>
                                                        <span>{topic.categoryName}</span>
                                                        <span>•</span>
                                                        <span>{topic.estimatedReadTime}</span>
                                                        {topic.status === 'draft' && <Tag color="orange">Bản nháp</Tag>}
                                                        {topic.status === 'review' && <Tag color="blue">Đang duyệt</Tag>}
                                                    </div>
                                                </Link>
                                            );
                                        })
                                    )}
                                </div>
                            </Card>
                        </Col>

                        {/* Right Content Area: Detailed Document Reader */}
                        <Col xs={24} lg={16} xl={17} style={{ minWidth: 0 }}>
                            <Card
                                style={{
                                    borderRadius: 14,
                                    border: '1px solid #e2e8f0',
                                    boxShadow: '0 2px 10px rgba(0, 0, 0, 0.03)',
                                    minHeight: 600
                                }}
                                bodyStyle={{ padding: 'clamp(12px, 4vw, 28px)' }}
                            >
                                {currentTopic ? (
                                    <HelpDocReader
                                        key={currentTopic.id}
                                        topic={currentTopic}
                                        relatedTopics={getRelatedHelpTopics(currentTopic, helpTopics, ctx)}
                                        onAskAiAboutTopic={handleAskAi}
                                    />
                                ) : <Empty description="Chưa có bài hướng dẫn." />}
                            </Card>
                        </Col>
                    </Row>
                </Layout>
            )}

            {/* TAB CONTENT 2: KNOWLEDGE HUB (VIDEO & MEDIA) */}
            {activeTab === 'knowledge' && (
                <Card
                    style={{
                        borderRadius: 14,
                        border: '1px solid #e2e8f0',
                        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.03)'
                    }}
                    bodyStyle={{ padding: 'clamp(12px, 4vw, 28px)' }}
                >
                    <KnowledgeMediaCenter
                        searchTerm={searchTerm}
                        videos={helpVideos}
                        onSelectTopic={handleSelectTopic}
                        canSelectTopic={canSelectVideoTopic}
                    />
                </Card>
            )}

            {/* TAB CONTENT 3: WHAT'S NEW & CHANGELOG */}
            {activeTab === 'changelog' && (
                <Card
                    style={{
                        borderRadius: 14,
                        border: '1px solid #e2e8f0',
                        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.03)'
                    }}
                    bodyStyle={{ padding: '28px 32px' }}
                >
                    <WhatsNewChangelog />
                </Card>
            )}

            {/* TAB CONTENT 4: HELP AI COPILOT */}
            {activeTab === 'ai' && (
                <HelpAiAssistant initialQuestion={aiInitialQuestion} onSelectTopic={handleSelectTopic} />
            )}
        </div>
    );
};

export default HelpPage;
