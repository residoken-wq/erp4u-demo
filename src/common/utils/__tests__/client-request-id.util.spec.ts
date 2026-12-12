import { BadRequestException } from '@nestjs/common';
import {
  acquireClientRequestLock,
  clientRequestFingerprint,
  extractClientRequestId,
  normalizeClientRequestId,
} from '../client-request-id.util';

describe('client-request-id.util', () => {
  it('ưu tiên header, sau đó body client_request_id/clientRequestId', () => {
    expect(extractClientRequestId({ client_request_id: 'body-1' }, { headers: { 'x-client-request-id': ' hdr-1 ' } })).toBe('hdr-1');
    expect(extractClientRequestId({ client_request_id: 'body-1' }, { headers: {} })).toBe('body-1');
    expect(extractClientRequestId({ clientRequestId: 'body-2' })).toBe('body-2');
    expect(extractClientRequestId({})).toBeUndefined();
  });

  it('chuẩn hoá và từ chối khoá sai định dạng', () => {
    expect(normalizeClientRequestId('  inv-adj_01 ')).toBe('inv-adj_01');
    expect(normalizeClientRequestId('   ')).toBeNull();
    expect(normalizeClientRequestId(undefined)).toBeNull();
    expect(() => normalizeClientRequestId('có dấu')).toThrow(BadRequestException);
    expect(() => normalizeClientRequestId('x'.repeat(65))).toThrow(BadRequestException);
  });

  it('fingerprint ổn định theo payload', () => {
    expect(clientRequestFingerprint({ a: 1 })).toBe(clientRequestFingerprint({ a: 1 }));
    expect(clientRequestFingerprint({ a: 1 })).not.toBe(clientRequestFingerprint({ a: 2 }));
  });

  it('chỉ khoá advisory trên Postgres', async () => {
    const manager: any = { query: jest.fn() };
    await acquireClientRequestLock(manager, 7, 'KEY-01', 'sqlite');
    expect(manager.query).not.toHaveBeenCalled();
    await acquireClientRequestLock(manager, 7, 'KEY-01', 'postgres');
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [7, 'KEY-01']);
  });
});
