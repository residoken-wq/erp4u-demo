import test from 'node:test';
import assert from 'node:assert/strict';
import { getProjectProgress } from '../projectProgress.ts';

test('getProjectProgress: dự án COMPLETED luôn trả 100% bất kể số việc DONE hay rỗng', () => {
    assert.deepEqual(getProjectProgress({ status: 'COMPLETED', tasks: [] }), {
        percent: 100,
        done: 0,
        total: 0,
        hasTasks: false,
        label: '100%',
    });

    assert.deepEqual(
        getProjectProgress({
            status: 'COMPLETED',
            tasks: [{ status: 'DONE' }, { status: 'TODO' }],
        }),
        {
            percent: 100,
            done: 1,
            total: 2,
            hasTasks: true,
            label: '100%',
        },
    );
});

test('getProjectProgress: dự án chưa COMPLETED và tổng việc = 0 trả "Chưa có công việc"', () => {
    assert.deepEqual(getProjectProgress({ status: 'ACTIVE', tasks: [] }), {
        percent: 0,
        done: 0,
        total: 0,
        hasTasks: false,
        label: 'Chưa có công việc',
    });

    assert.deepEqual(getProjectProgress(null), {
        percent: 0,
        done: 0,
        total: 0,
        hasTasks: false,
        label: 'Chưa có công việc',
    });
});

test('getProjectProgress: dự án chưa COMPLETED tính theo tỷ lệ việc DONE / tổng việc', () => {
    assert.deepEqual(
        getProjectProgress({
            status: 'ACTIVE',
            tasks: [{ status: 'DONE' }, { status: 'IN_PROGRESS' }, { status: 'TODO' }],
        }),
        {
            percent: 33,
            done: 1,
            total: 3,
            hasTasks: true,
            label: '33%',
        },
    );

    assert.deepEqual(
        getProjectProgress({
            status: 'PLANNING',
            tasks: [{ status: 'DONE' }, { status: 'DONE' }],
        }),
        {
            percent: 100,
            done: 2,
            total: 2,
            hasTasks: true,
            label: '100%',
        },
    );
});
