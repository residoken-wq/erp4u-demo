import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getListErrorResponse, classifyListError } from '../fetchFallback.ts';

describe('fetchFallback', () => {
  describe('getListErrorResponse', () => {
    it('extracts response object when present and returns undefined for nullish or primitives', () => {
      const response = { status: 403 };
      assert.equal(getListErrorResponse({ response }), response);
      assert.equal(getListErrorResponse(null), undefined);
      assert.equal(getListErrorResponse(undefined), undefined);
      assert.equal(getListErrorResponse('lỗi mạng'), undefined);
      assert.equal(getListErrorResponse(0), undefined);
    });
  });

  describe('classifyListError', () => {
    it('returns package upgrade message for HTTP 402 with known package or fallback message', () => {
      assert.deepEqual(
        classifyListError({ response: { status: 402, data: { package: 'FINANCE' } } }),
        {
          data: [],
          unavailableMessage: 'Tính năng yêu cầu gói Tài chính. Liên hệ quản trị viên để nâng cấp.',
        },
      );

      assert.deepEqual(
        classifyListError({ response: { status: 402, data: { requiredPackage: 'sales' } } }),
        {
          data: [],
          unavailableMessage: 'Tính năng yêu cầu gói Bán hàng & CRM. Liên hệ quản trị viên để nâng cấp.',
        },
      );

      assert.deepEqual(
        classifyListError({ response: { status: 402, data: {} } }),
        {
          data: [],
          unavailableMessage: 'Tính năng yêu cầu nâng cấp gói dịch vụ. Liên hệ quản trị viên để nâng cấp.',
        },
      );
    });

    it('returns permission message for HTTP 403', () => {
      assert.deepEqual(
        classifyListError({ response: { status: 403 } }),
        {
          data: [],
          unavailableMessage: 'Bạn không có quyền xem dữ liệu này',
        },
      );
    });

    it('returns empty data and null unavailableMessage for other statuses or invalid errors', () => {
      assert.deepEqual(classifyListError({ response: { status: 500 } }), {
        data: [],
        unavailableMessage: null,
      });
      assert.deepEqual(classifyListError({ response: { status: 0 } }), {
        data: [],
        unavailableMessage: null,
      });
      assert.deepEqual(classifyListError(new Error('Network Error')), {
        data: [],
        unavailableMessage: null,
      });
      assert.deepEqual(classifyListError(null), {
        data: [],
        unavailableMessage: null,
      });
      assert.deepEqual(classifyListError(''), {
        data: [],
        unavailableMessage: null,
      });
    });
  });
});
