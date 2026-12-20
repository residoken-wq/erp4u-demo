import React from 'react';
import { Result, Button } from 'antd';
import { CloudOutlined } from '@ant-design/icons';
import { AddonKey, getAddonLabel } from '../config/packages';

interface AddonUnavailablePageProps {
  addon?: AddonKey | string;
  showHomeButton?: boolean;
}

const AddonUnavailablePage: React.FC<AddonUnavailablePageProps> = ({
  addon,
  showHomeButton = true,
}) => {
  const addonName = addon ? getAddonLabel(addon) : 'mở rộng';

  return (
    <div style={{ padding: '48px 24px', display: 'flex', justifyContent: 'center' }}>
      <Result
        icon={<CloudOutlined style={{ color: '#272F72', fontSize: 64 }} />}
        status="info"
        title={`Tính năng ${addonName} có trên ERP4U Cloud`}
        subTitle="Tính năng này thuộc phiên bản đám mây (ERP4U Cloud) và chưa được cài đặt trên phiên bản Open-Core hiện tại."
        extra={showHomeButton ? (
          <Button type="primary" onClick={() => (window.location.href = '/')}>
            Về trang chủ
          </Button>
        ) : null}
      />
    </div>
  );
};

export default AddonUnavailablePage;
