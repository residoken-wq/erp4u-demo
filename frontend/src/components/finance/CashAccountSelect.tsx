import React, { useEffect, useState } from 'react';
import { Select, Tag } from 'antd';
import api from '../../utils/api';
import {
  CashAccountOption,
  formatCashAccountLabel,
  pickDefaultCashAccountId,
} from '../../utils/cashAccountHelpers';

interface Props {
  value?: number | null;
  onChange?: (val: number | undefined) => void;
  accounts?: CashAccountOption[];
  placeholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  autoSelectDefault?: boolean;
  channel?: 'CASH' | 'BANK';
  style?: React.CSSProperties;
  size?: 'small' | 'middle' | 'large';
}

const CashAccountSelect: React.FC<Props> = ({
  value,
  onChange,
  accounts: externalAccounts,
  placeholder = 'Chọn quỹ / tài khoản...',
  disabled = false,
  allowClear = false,
  autoSelectDefault = true,
  channel,
  style,
  size,
}) => {
  const [internalAccounts, setInternalAccounts] = useState<CashAccountOption[]>([]);
  const [loading, setLoading] = useState(false);

  const accounts = externalAccounts ?? internalAccounts;

  useEffect(() => {
    if (externalAccounts) return;
    let mounted = true;
    setLoading(true);
    api
      .get('/lookups/cash-accounts')
      .then((res) => {
        if (!mounted) return;
        const list = Array.isArray(res.data) ? res.data : [];
        setInternalAccounts(list);
      })
      .catch(() => {
        if (mounted) setInternalAccounts([]);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [externalAccounts]);

  const selectable = accounts.filter(
    (a) => a.is_active !== false && !a.is_system && a.type !== 'UNCLASSIFIED',
  );

  useEffect(() => {
    if (!autoSelectDefault || !onChange) return;
    if (value !== undefined && value !== null) return;
    if (selectable.length === 0) return;
    const defaultId = pickDefaultCashAccountId(selectable, undefined, channel);
    if (defaultId !== undefined) {
      onChange(defaultId);
    }
  }, [autoSelectDefault, channel, value, onChange, selectable.length]);

  return (
    <Select
      value={value ?? undefined}
      onChange={onChange}
      loading={loading}
      disabled={disabled}
      allowClear={allowClear}
      showSearch
      size={size}
      style={{ width: '100%', ...style }}
      placeholder={placeholder}
      optionFilterProp="label"
      options={selectable.map((acc) => ({
        value: acc.id,
        label: formatCashAccountLabel(acc),
        account: acc,
      }))}
      optionRender={(option: any) => {
        const acc: CashAccountOption | undefined = option?.data?.account;
        if (!acc) return option.label;
        return (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span>
              <Tag color={acc.type === 'BANK' ? 'blue' : 'green'} style={{ marginRight: 6 }}>
                {acc.type === 'BANK' ? 'NH' : 'TM'}
              </Tag>
              {acc.name}
              {acc.account_number_masked ? (
                <span style={{ color: '#888', fontSize: 12, marginLeft: 6 }}>
                  {acc.bank_name ? `${acc.bank_name} ` : ''}({acc.account_number_masked})
                </span>
              ) : null}
            </span>
            {acc.is_default && <Tag color="gold">Mặc định</Tag>}
          </div>
        );
      }}
    />
  );
};

export default CashAccountSelect;
