import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createInitialAnalyticsLoadState,
    finishAnalyticsLoad,
    isLatestRequest,
    resolveAnalyticsFailure,
    resolveAnalyticsSuccess,
    topProductRowKey,
} from '../salesStrategyDashboard.ts';

test('isLatestRequest chỉ trả về true cho lượt tải mới nhất', () => {
    let seq = 0;
    const reqA = ++seq;
    const reqB = ++seq;
    assert.equal(isLatestRequest(reqA, seq), false);
    assert.equal(isLatestRequest(reqB, seq), true);
});

test('Phản hồi cũ (A về sau B) bị bỏ qua, không ghi đè dữ liệu và users của B', () => {
    let latestSeq = 0;
    let state = createInitialAnalyticsLoadState<{ filter: string }, { id: number }>();

    const reqA = ++latestSeq;
    const reqB = ++latestSeq;

    // Lượt B về trước
    state = resolveAnalyticsSuccess(state, reqB, latestSeq, { filter: 'B' }, [{ id: 2 }]);
    state = finishAnalyticsLoad(state, reqB, latestSeq);
    assert.deepEqual(state.data, { filter: 'B' });
    assert.deepEqual(state.users, [{ id: 2 }]);
    assert.equal(state.loading, false);
    assert.equal(state.loadError, false);

    // Lượt A về sau -> bị bỏ qua hoàn toàn
    state = resolveAnalyticsSuccess(state, reqA, latestSeq, { filter: 'A' }, [{ id: 1 }]);
    state = finishAnalyticsLoad(state, reqA, latestSeq);
    assert.deepEqual(state.data, { filter: 'B' });
    assert.deepEqual(state.users, [{ id: 2 }]);
    assert.equal(state.loading, false);
});

test('Lỗi của lượt cũ không xoá dữ liệu của lượt mới và không tắt loading khi lượt mới đang chạy', () => {
    let latestSeq = 0;
    let state = createInitialAnalyticsLoadState<{ filter: string }, { id: number }>();

    const reqA = ++latestSeq;
    state = resolveAnalyticsSuccess(state, reqA, latestSeq, { filter: 'A' }, [{ id: 1 }]);
    state = finishAnalyticsLoad(state, reqA, latestSeq);

    // Bắt đầu B rồi ngay lập tức chuyển sang C
    const reqB = ++latestSeq;
    state = { ...state, loading: true, loadError: false };
    const reqC = ++latestSeq;

    // Lỗi B về khi C đang chạy -> bỏ qua, giữ loading=true
    state = resolveAnalyticsFailure(state, reqB, latestSeq);
    state = finishAnalyticsLoad(state, reqB, latestSeq);
    assert.equal(state.loading, true);
    assert.equal(state.loadError, false);
    assert.deepEqual(state.data, { filter: 'A' });

    // C thành công -> cập nhật dữ liệu C và tắt loading
    state = resolveAnalyticsSuccess(state, reqC, latestSeq, { filter: 'C' }, [{ id: 3 }]);
    state = finishAnalyticsLoad(state, reqC, latestSeq);
    assert.equal(state.loading, false);
    assert.deepEqual(state.data, { filter: 'C' });
});

test('Lỗi của lượt mới nhất xoá số liệu cũ và tắt loading', () => {
    let latestSeq = 0;
    let state = createInitialAnalyticsLoadState<{ filter: string }, { id: number }>();

    const reqA = ++latestSeq;
    state = resolveAnalyticsSuccess(state, reqA, latestSeq, { filter: 'A' }, [{ id: 1 }]);
    state = finishAnalyticsLoad(state, reqA, latestSeq);
    assert.deepEqual(state.data, { filter: 'A' });

    const reqB = ++latestSeq;
    state = { ...state, loading: true, loadError: false };

    // B lỗi -> xoá số liệu của A (data = null) và bật loadError
    state = resolveAnalyticsFailure(state, reqB, latestSeq);
    state = finishAnalyticsLoad(state, reqB, latestSeq);
    assert.equal(state.data, null);
    assert.equal(state.loadError, true);
    assert.equal(state.loading, false);

    // A (nếu còn pending từ trước) về muộn không được phục hồi số liệu
    state = resolveAnalyticsSuccess(state, reqA, latestSeq, { filter: 'A' }, [{ id: 1 }]);
    assert.equal(state.data, null);
    assert.equal(state.loadError, true);
});

test('topProductRowKey tạo khoá ổn định và không trùng cho 2 dòng cùng SKU', () => {
    const legacyRow = { sku: 'BALO-01', productName: 'BALO-01', category: '' };
    const linkedRow = { sku: 'BALO-01', productName: 'Balo Demo 01', category: 'Balo' };
    const duplicateSameFields = { sku: 'BALO-01', productName: 'Balo Demo 01', category: 'Balo' };

    const key0 = topProductRowKey(legacyRow, 0);
    const key1 = topProductRowKey(linkedRow, 1);
    const key2 = topProductRowKey(duplicateSameFields, 2);

    assert.equal(key0, 'BALO-01|BALO-01||0');
    assert.equal(key1, 'BALO-01|Balo Demo 01|Balo|1');
    assert.equal(key2, 'BALO-01|Balo Demo 01|Balo|2');
    assert.notEqual(key0, key1);
    assert.notEqual(key1, key2);
    assert.equal(topProductRowKey({}, undefined), '|||0');
});
