import React, { useEffect, useState } from 'react';
import { DollarOutlined, WalletOutlined, AuditOutlined, ShoppingCartOutlined, FileTextOutlined } from '@ant-design/icons';
import { Col, Row, Tooltip } from 'antd';
import clsx from 'clsx';
import { formatCurrencyVND } from '../../utils/alertsHelper';
import { formatCompactVnd } from '../../utils/chartHelpers';

interface SalesKpiDashboardProps {
  metrics?: {
    totalRevenue: number;
    totalPaid: number;
    totalRemaining: number;
    count: number;
    processingCount: number;
  };
  isMobile: boolean;
}

const NumberCounter = ({ value, isCurrency }: { value: number, isCurrency: boolean }) => {
  const [displayValue, setDisplayValue] = useState(value);

  useEffect(() => {
    let start = 0;
    const end = value;
    const duration = 1000;
    const stepTime = 20;
    const steps = Math.ceil(duration / stepTime);
    const increment = (end - start) / steps;
    let current = start;

    const timer = setInterval(() => {
      current += increment;
      if ((increment > 0 && current >= end) || (increment < 0 && current <= end) || increment === 0) {
        setDisplayValue(end);
        clearInterval(timer);
      } else {
        setDisplayValue(Math.round(current));
      }
    }, stepTime);

    return () => clearInterval(timer);
  }, [value]);

  const compact = isCurrency && Math.abs(value) >= 10_000_000_000;
  const formatted = isCurrency ? formatCurrencyVND(displayValue) : displayValue.toLocaleString('vi-VN');

  return (
    <span className="text-xl tracking-tight font-medium" style={{ overflowWrap: 'anywhere' }}>
      {compact ? (
        <Tooltip title={formatCurrencyVND(value)}>
          <span>{formatCompactVnd(displayValue)} ₫</span>
        </Tooltip>
      ) : formatted}
    </span>
  );
};

export const SalesKpiDashboard: React.FC<SalesKpiDashboardProps> = ({ metrics, isMobile }) => {
  const cards = [
    {
      title: "Tổng GT",
      value: metrics?.totalRevenue,
      prefixIcon: <DollarOutlined />,
      isCurrency: true,
      colorClass: "glass-panel from-blue-50/50 to-white/50 text-blue-600 border-blue-200/50"
    },
    {
      title: "Thực Thu",
      value: metrics?.totalPaid,
      prefixIcon: <WalletOutlined />,
      isCurrency: true,
      colorClass: "glass-panel from-green-50/50 to-white/50 text-green-600 border-green-200/50"
    },
    {
      title: "Công Nợ",
      value: metrics?.totalRemaining,
      prefixIcon: <AuditOutlined />,
      isCurrency: true,
      colorClass: "glass-panel from-orange-50/50 to-white/50 text-orange-600 border-orange-200/50"
    },
    ...(!isMobile ? [
      {
        title: "Số Đơn",
        value: metrics?.count,
        prefixIcon: <ShoppingCartOutlined />,
        isCurrency: false,
        colorClass: "glass-panel from-indigo-50/50 to-white/50 text-indigo-600 border-indigo-200/50"
      },
      {
        title: "Đang XL",
        value: metrics?.processingCount,
        prefixIcon: <FileTextOutlined />,
        isCurrency: false,
        colorClass: "glass-panel from-yellow-50/50 to-white/50 text-yellow-600 border-yellow-200/50"
      }
    ] : [])
  ];

  return (
    <Row gutter={[12, 12]} wrap className="pb-3 pt-2">
      {cards.map((card) => (
        <Col key={card.title} xs={24} sm={12} md={12} lg={8} xl={card.isCurrency ? 6 : 3}>
          <div
            className={clsx(
              "h-full px-3 py-2 rounded-xl bg-gradient-to-br hover:shadow-lg transition-all duration-200 hover:-translate-y-1 cursor-default border",
              card.colorClass
            )}
          >
            <div className="flex items-center gap-2 mb-1 opacity-80">
              <span className="text-lg">{card.prefixIcon}</span>
              <span className="font-heading font-medium text-sm md:text-base">{card.title}</span>
            </div>
            {card.value === undefined
              ? <span role="status">Đang tải…</span>
              : <NumberCounter value={card.value} isCurrency={card.isCurrency} />}
          </div>
        </Col>
      ))}
    </Row>
  );
};

