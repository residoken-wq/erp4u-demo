import React from 'react';
import { Button, Dropdown, Modal, Tooltip } from 'antd';
import { CopyOutlined, DownOutlined, LinkOutlined, ReloadOutlined } from '@ant-design/icons';
import type { PortalExpiryInfo } from '../../utils/portalLinkHelper';

interface PortalLinkMenuProps {
    /** Nhãn nút; bỏ trống thì chỉ hiện biểu tượng (dùng trong bảng). */
    label?: string;
    title: string;
    hasLink: boolean;
    expiry: PortalExpiryInfo;
    canUpdate: boolean;
    loading: boolean;
    renewQuestion: string;
    onCopy: () => void;
    onRenew: () => void;
}

/** Một nút gom hạn dùng, sao chép và tạo lại link cổng. */
const PortalLinkMenu: React.FC<PortalLinkMenuProps> = ({
    label, title, hasLink, expiry, canUpdate, loading, renewQuestion, onCopy, onRenew,
}) => {
    const confirmRenew = () => {
        if (!hasLink) return onRenew();
        Modal.confirm({ title: renewQuestion, okText: 'Tạo link mới', cancelText: 'Hủy', onOk: () => { onRenew(); } });
    };
    const items = [
        ...(expiry.text ? [{ key: 'expiry', disabled: true, danger: expiry.expired, label: expiry.tooltip || expiry.text }] : []),
        ...(hasLink ? [{ key: 'copy', icon: <CopyOutlined />, label: 'Sao chép link', disabled: expiry.expired }] : []),
        ...(canUpdate ? [{ key: 'renew', icon: <ReloadOutlined />, label: hasLink ? 'Tạo link mới' : 'Tạo link' }] : []),
    ];
    const button = (
        <Button
            type={label ? 'default' : 'text'}
            danger={expiry.expired}
            loading={loading}
            aria-label={title}
            icon={<LinkOutlined style={label || expiry.expired ? undefined : { color: '#722ed1' }} />}
        >
            {label && <>{label} <DownOutlined /></>}
        </Button>
    );
    return (
        <Dropdown
            trigger={['click']}
            disabled={loading}
            menu={{ items, onClick: ({ key }) => { if (key === 'copy') onCopy(); if (key === 'renew') confirmRenew(); } }}
        >
            {label ? button : <Tooltip title={title}>{button}</Tooltip>}
        </Dropdown>
    );
};

export default PortalLinkMenu;
