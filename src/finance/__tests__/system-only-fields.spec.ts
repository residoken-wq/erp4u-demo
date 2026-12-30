import { stripSystemOnlyTransactionFields } from '../finance.controller';

describe('stripSystemOnlyTransactionFields', () => {
  it('bỏ trường hệ thống và trường nội bộ, giữ trường người dùng nhập', () => {
    expect(stripSystemOnlyTransactionFields({
      amount: 100, date: '2026-12-30', cod_tracking_code: 'X', payment_return_reason: 'y', _internal: 1, _autoAccount: true,
    })).toEqual({ amount: 100, date: '2026-12-30' });
  });
});
