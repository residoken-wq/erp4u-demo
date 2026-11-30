import { QuestionCircleOutlined } from '@ant-design/icons';
import { Button, Popover, Space, Tag } from 'antd';
import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { HELP_TOPICS } from '../../data/help/helpTopicsData';
import { useEntitlements } from '../../hooks/useEntitlements';
import { getContextHelp } from '../../utils/helpContext';
import { helpArticlePath } from '../../utils/helpSearch';
import type { UserWithPermissions } from '../../utils/permissions';

const statuses = {
    draft: { text: 'Bản nháp', color: 'orange' },
    review: { text: 'Đang duyệt', color: 'blue' },
    approved: { text: 'Đã duyệt', color: 'green' },
};

function ContextHelpPopover({ pathname, user }: { pathname: string; user?: UserWithPermissions | null }) {
    const [open, setOpen] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const navigate = useNavigate();
    const { isEnabled, loading } = useEntitlements();
    const allTopics = getContextHelp(pathname, HELP_TOPICS, {
        isPackageEnabled: pkg => !loading && isEnabled(pkg),
        user,
    }, Infinity);
    const topics = allTopics.slice(0, 5);
    const moreCount = allTopics.length - topics.length;
    if (!topics.length) return null;

    return (
        <Popover
            title="Hướng dẫn cho màn hình này"
            trigger="click"
            placement="bottomRight"
            open={open}
            onOpenChange={setOpen}
            afterOpenChange={visible => {
                if (visible) contentRef.current?.focus();
            }}
            content={
                <div
                    ref={contentRef}
                    tabIndex={-1}
                    role="group"
                    aria-label="Hướng dẫn cho màn hình này"
                    onKeyDown={event => {
                        if (event.key !== 'Escape') return;
                        event.stopPropagation();
                        setOpen(false);
                        triggerRef.current?.focus();
                    }}
                >
                    <Space direction="vertical" style={{ maxWidth: 'min(320px, 75vw)' }}>
                        {topics.map(topic => {
                            const status = topic.status ? statuses[topic.status] : undefined;
                            return (
                                <div key={topic.id}>
                                    <Button type="link" style={{ padding: 0, height: 'auto', whiteSpace: 'normal', textAlign: 'left' }}
                                        onClick={() => {
                                            setOpen(false);
                                            navigate(helpArticlePath(topic.id));
                                        }}>
                                        {topic.title}
                                    </Button>{' '}
                                    <Tag color={status?.color}>{status?.text ?? 'Chưa gắn trạng thái'}</Tag>
                                </div>
                            );
                        })}
                        {moreCount > 0 && (
                            <span>Còn {moreCount} bài khác cho màn hình này trong trang Hướng dẫn.</span>
                        )}
                        <Link to="/help">Xem tất cả hướng dẫn</Link>
                    </Space>
                </div>
            }
        >
            <Button ref={triggerRef} type="text" icon={<QuestionCircleOutlined />} aria-label="Trợ giúp theo ngữ cảnh" aria-expanded={open} />
        </Popover>
    );
}

export default function ContextHelpButton({ user }: { user?: UserWithPermissions | null }) {
    const { pathname } = useLocation();
    if (/^\/(?:help|login|activate|portal)(?:\/|$)/i.test(pathname)) return null;
    return <ContextHelpPopover key={pathname} pathname={pathname} user={user} />;
}
