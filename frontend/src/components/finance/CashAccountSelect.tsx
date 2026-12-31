import React, { useEffect, useState } from 'react';
import { Select, Tag } from 'antd';
import api from '../../utils/api';
import {
  CashAccountOption,
  formatCashAccountLabel,
  isSelectableCashAccount,
  pickDefaultCashAccountId,
} from '../../utils/cashAccountHelpers';

import { useEntitlements } from '../../hooks/useEntitlements';
import { PackageKey } from '../../config/packages';
import EmptyOptionsHint from '../common/EmptyOptionsHint';
import usePermission from '../../hooks/usePermission';

export interface AccountState {
  loading: boolean;
  error: boolean;
  onReload: () => void;
}

export function useCashAccounts(enabled = true) {
  const [accounts, setAccounts] = useState<CashAccountOption[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    setError(false);
    api.get('/lookups/cash-accounts')
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new Error('Invalid accounts');
        if (active) setAccounts(data);
      })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [enabled, revision]);

  return { accounts: enabled ? accounts : [], state: { loading, error, onReload: () => setRevision(n => n + 1) } };
}

export function CashAccountHint({ state }: { state: AccountState }) {
  const finance = usePermission('FINANCE');
  const { loading, isEnabled } = useEntitlements();
  return <EmptyOptionsHint {...state} hasOptions={false} label="quỹ / tài khoản khả dụng"
    to={!loading && isEnabled(PackageKey.FINANCE) && finance.canView && finance.canCreate ? '/finance?tab=CASH_ACCOUNTS' : undefined}
    linkText="Tạo quỹ / tài khoản" />;
}

interface Props {
  accountState?: AccountState;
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
  accountState,
  placeholder = 'Chọn quỹ / tài khoản...',
  disabled = false,
  allowClear = false,
  autoSelectDefault = true,
  channel,
  style,
  size,
}) => {
  const internal = useCashAccounts(!externalAccounts);
  const accounts = externalAccounts ?? internal.accounts;
  const state = externalAccounts ? accountState : internal.state;
  const loading = state?.loading;

  const selectable = accounts.filter(isSelectableCashAccount);

  useEffect(() => {
    if (!autoSelectDefault || !onChange) return;
    if (value !== undefined && value !== null) return;
    if (selectable.length === 0) return;
    const defaultId = pickDefaultCashAccountId(selectable, undefined, channel);
    if (defaultId !== undefined) {
      onChange(defaultId);
    }
  }, [autoSelectDefault, channel, value, onChange, selectable.length]);

  if (state && !selectable.length) return <CashAccountHint state={state} />;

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
