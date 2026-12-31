import React, { useState } from 'react';
import { Button, Popconfirm, Space, Tag, Tooltip, message } from 'antd';
import { LinkOutlined, ReloadOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import { portalLink } from '../../utils/deepLink';
import { formatPortalExpiryInfo } from '../../utils/portalLinkHelper';

interface PoPortalLinkActionsProps {
    po: any;
    canUpdate: boolean;
    onLinkRenewed: (uuid: string, expiresAt: string | null) => void;
}

const PoPortalLinkActions: React.FC<PoPortalLinkActionsProps> = ({ po, canUpdate, onLinkRenewed }) => {
    const [renewing, setRenewing] = useState(false);
    const expiryInfo = formatPortalExpiryInfo({
        hasUuid: Boolean(po?.uuid),
        expiresAt: po?.portal_expires_at,
        activeUntilCompleted: true,
    });

    const copyLink = async (uuid?: string | null) => {
        const link = portalLink(window.location.origin, 'po', uuid);
        if (!link) return false;
        try {
            await navigator.clipboard.writeText(link);
            return true;
        } catch {
            return false;
        }
    };

    const handleCopy = async () => {
        if (!po?.uuid) {
            message.warning('PO chưa có mã portal, không thể sao chép link');
            return;
        }
        if (expiryInfo.expired) {
            message.warning('Link cổng PO đã hết hạn. Vui lòng bấm "Tạo link mới".');
            return;
        }
        const copied = await copyLink(po.uuid);
        if (copied) {
            message.success('Đã sao chép link cổng PO!');
        } else {
            message.warning('Không thể truy cập bộ nhớ tạm để sao chép link');
        }
    };

    const handleRenew = async () => {
        if (!po?.id || !canUpdate || renewing) return;
        setRenewing(true);
        try {
            const res = await api.post(`/purchasing/${po.id}/portal-link`);
            const nextUuid = res.data?.uuid;
            const nextExpiresAt = res.data?.expires_at ?? null;
            onLinkRenewed(nextUuid, nextExpiresAt);
            const copied = await copyLink(nextUuid);
            if (copied) {
                message.success('Đã tạo link mới và sao chép vào bộ nhớ tạm!');
            } else {
                message.success('Đã tạo link mới!');
            }
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không thể tạo link cổng PO mới');
        } finally {
            setRenewing(false);
        }
    };

    return (
        <Space size={6} wrap>
            <Button icon={<LinkOutlined />} onClick={handleCopy}>
                Sao chép link cổng PO
            </Button>
            {expiryInfo.text && (
                <Tooltip title={expiryInfo.tooltip}>
                    <Tag
                        color={expiryInfo.expired ? 'error' : po?.portal_expires_at == null ? 'processing' : 'default'}
                        style={{ margin: 0 }}
                    >
                        {expiryInfo.text}
                    </Tag>
                </Tooltip>
            )}
            {canUpdate && po?.id && (
                <Popconfirm
                    title="Link cũ sẽ không dùng được nữa. Tạo link mới cho đơn hàng này?"
                    okText="Tạo link mới"
                    cancelText="Hủy"
                    onConfirm={handleRenew}
                >
                    <Button icon={<ReloadOutlined />} loading={renewing}>
                        Tạo link mới
                    </Button>
                </Popconfirm>
            )}
        </Space>
    );
};

export default PoPortalLinkActions;
