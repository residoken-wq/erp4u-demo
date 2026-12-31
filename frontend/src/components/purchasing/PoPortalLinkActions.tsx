import React, { useEffect, useRef } from 'react';
import { Button, Popconfirm, Space, Tag, Tooltip, message } from 'antd';
import { LinkOutlined, ReloadOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import usePendingActions from '../../hooks/usePendingActions';
import { portalLink } from '../../utils/deepLink';
import { formatPortalExpiryInfo } from '../../utils/portalLinkHelper';

interface PoPortalLinkActionsProps {
    po: any;
    canUpdate: boolean;
    isOpen?: boolean;
    onLinkRenewed: (poId: number, uuid: string, expiresAt: string | null) => void;
}

const PoPortalLinkActions: React.FC<PoPortalLinkActionsProps> = ({
    po,
    canUpdate,
    isOpen = true,
    onLinkRenewed,
}) => {
    const { pending, start, finish } = usePendingActions<number>();
    const currentPoId = Number(po?.id);
    const renewing = Number.isSafeInteger(currentPoId) && currentPoId > 0 && pending.has(currentPoId);

    const latestContextRef = useRef({ poId: po?.id, isOpen });
    latestContextRef.current = { poId: po?.id, isOpen };
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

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
        const requestPoId = Number(po?.id);
        if (!Number.isSafeInteger(requestPoId) || requestPoId <= 0 || !canUpdate || !start(requestPoId)) return;
        try {
            const res = await api.post(`/purchasing/${requestPoId}/portal-link`);
            const nextUuid = res.data?.uuid;
            const nextExpiresAt = res.data?.expires_at ?? null;
            onLinkRenewed(requestPoId, nextUuid, nextExpiresAt);
            const stillViewingSamePo =
                mountedRef.current &&
                latestContextRef.current.isOpen !== false &&
                Number(latestContextRef.current.poId) === requestPoId;
            if (stillViewingSamePo) {
                const copied = await copyLink(nextUuid);
                if (copied) {
                    message.success('Đã tạo link mới và sao chép vào bộ nhớ tạm!');
                    return;
                }
            }
            message.success('Đã tạo link mới!');
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không thể tạo link cổng PO mới');
        } finally {
            finish(requestPoId);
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
