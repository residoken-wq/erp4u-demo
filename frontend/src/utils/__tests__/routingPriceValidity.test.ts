import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatRoutingValidityText,
  getRoutingPriceValidity,
  routingValidityTag,
} from '../routingPriceValidity.ts';

describe('routingPriceValidity', () => {
  it('phân loại trạng thái theo ngày VN', () => {
    assert.equal(getRoutingPriceValidity(null, null, '2026-06-01'), 'NO_LIMIT');
    assert.equal(getRoutingPriceValidity('2026-01-01', '2026-12-31', '2026-06-01'), 'ACTIVE');
    assert.equal(getRoutingPriceValidity('2026-01-01', '2026-05-31', '2026-06-01'), 'EXPIRED');
    assert.equal(getRoutingPriceValidity('2026-07-01', null, '2026-06-01'), 'NOT_STARTED');
  });

  it('ngày biên: đúng ngày bắt đầu / hết hạn vẫn hiệu lực', () => {
    assert.equal(getRoutingPriceValidity('2026-06-01', null, '2026-06-01'), 'ACTIVE');
    assert.equal(getRoutingPriceValidity(null, '2026-06-01', '2026-06-01'), 'ACTIVE');
    assert.equal(getRoutingPriceValidity(null, '2026-06-01', '2026-06-02'), 'EXPIRED');
  });

  it('chấp nhận timestamp ISO và quy về ngày VN', () => {
    // 2026-05-31T18:00Z = 01/06/2026 01:00 giờ VN
    assert.equal(getRoutingPriceValidity('2026-05-31T18:00:00.000Z', null, '2026-06-01'), 'ACTIVE');
    assert.equal(getRoutingPriceValidity('2026-05-31T18:00:00.000Z', null, '2026-05-31'), 'NOT_STARTED');
  });

  it('định dạng text hiệu lực', () => {
    assert.equal(formatRoutingValidityText(null, null), 'Không thời hạn');
    assert.equal(formatRoutingValidityText('2026-01-05', '2026-12-31'), 'Hiệu lực: 05/01/2026 → 31/12/2026');
    assert.equal(formatRoutingValidityText('2026-01-05', null), 'Hiệu lực: 05/01/2026 → ...');
  });

  it('tag chỉ hiện khi hết hạn / chưa hiệu lực', () => {
    assert.deepEqual(routingValidityTag('EXPIRED'), { label: 'Hết hạn', color: 'red' });
    assert.deepEqual(routingValidityTag('NOT_STARTED'), { label: 'Chưa hiệu lực', color: 'orange' });
    assert.equal(routingValidityTag('ACTIVE'), null);
    assert.equal(routingValidityTag('NO_LIMIT'), null);
  });
});
