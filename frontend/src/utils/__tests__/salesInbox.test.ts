import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    DEFAULT_LEAD_IDLE_DAYS,
    readSalesInboxOrders,
    selectIdleLeads,
    selectOpenQuotations,
    selectOverdueDeliveryOrders,
    type InboxLeadRecord,
    type InboxOrderRecord,
} from '../salesInbox.ts';
import { getSalesOrderStatusMeta } from '../salesOrderFilters.ts';
import { salesOrderStatus } from '../salesOrderStatus.ts';

describe('salesInbox helpers', () => {
    const now = '2026-12-26T10:00:00+07:00';

    it('keeps lite counts and ordering for both scopes after reading the inbox groups', () => {
        const quotations = [
            { id: 2, status: 'QUOTATION', assigned_to_id: 10, order_date: '2026-12-24' },
            { id: 1, status: 'QUOTATION', assigned_to_id: 20, order_date: '2026-12-24' },
        ];
        const overdue = [
            { id: 3, status: 'DEPOSITED', assigned_to_id: 20, delivery_date: '2026-12-25' },
            { id: 4, status: 'SO_PENDING', assigned_to_id: 10, delivery_date: '2026-12-23' },
        ];
        const lite = [...quotations, ...overdue,
            { id: 5, status: 'CANCELLED', delivery_date: '2026-12-22' },
            { id: 6, status: 'DEPOSITED', delivery_date: '2026-12-26' },
        ];
        const items = readSalesInboxOrders({ quotations, overdue });
        for (const scope of ['MINE', 'TEAM'] as const) {
            const options = { scope, currentUserId: 10, now };
            assert.deepEqual(selectOpenQuotations(items, options), selectOpenQuotations(lite, options));
            assert.deepEqual(selectOverdueDeliveryOrders(items, options), selectOverdueDeliveryOrders(lite, options));
        }
        assert.deepEqual(readSalesInboxOrders(null), []);
        assert.deepEqual(readSalesInboxOrders({ quotations, overdue: {} }), quotations);
    });

    describe('selectIdleLeads', () => {
        it('filters leads matching exact idle threshold and sorts most idle first', () => {
            const leads: InboxLeadRecord[] = [
                {
                    id: 1,
                    name: 'Lead 2 ngay (khong vao)',
                    type: 'LEAD',
                    lead_status: 'NEW',
                    assigned_to_id: 10,
                    history: [{ date: '2026-12-24T12:00:00+07:00', note: 'Goi dien' }],
                },
                {
                    id: 2,
                    name: 'Lead dung nguong 3 ngay',
                    type: 'LEAD',
                    lead_status: 'CONTACTED',
                    assigned_to_id: 10,
                    history: [{ date: '2026-12-23T10:00:00+07:00', note: 'Nhan tin' }],
                },
                {
                    id: 3,
                    name: 'Lead 5 ngay (fallback updated_at)',
                    type: 'LEAD',
                    lead_status: 'QUALIFIED',
                    assigned_to_id: 10,
                    history: [],
                    updated_at: '2026-12-21T08:00:00+07:00',
                },
                {
                    id: 4,
                    name: 'Lead da WON',
                    type: 'LEAD',
                    lead_status: 'WON',
                    assigned_to_id: 10,
                    updated_at: '2026-12-10T08:00:00+07:00',
                },
                {
                    id: 5,
                    name: 'Lead da LOST',
                    type: 'LEAD',
                    lead_status: 'LOST',
                    assigned_to_id: 10,
                    updated_at: '2026-12-10T08:00:00+07:00',
                },
                {
                    id: 6,
                    name: 'Khach hang CUSTOMER',
                    type: 'CUSTOMER',
                    lead_status: 'NEW',
                    assigned_to_id: 10,
                    updated_at: '2026-12-10T08:00:00+07:00',
                },
                {
                    id: 7,
                    name: 'Lead ngung hoat dong',
                    type: 'LEAD',
                    lead_status: 'NEW',
                    is_active: false,
                    assigned_to_id: 10,
                    updated_at: '2026-12-10T08:00:00+07:00',
                },
                {
                    id: 8,
                    name: 'Lead thieu ngay hoat dong',
                    type: 'LEAD',
                    lead_status: 'NEW',
                    assigned_to_id: 10,
                    history: [],
                    updated_at: null,
                    created_at: null,
                },
                {
                    id: 9,
                    name: 'Lead cua nguoi khac',
                    type: 'LEAD',
                    lead_status: 'NEGOTIATION',
                    assigned_to_id: 99,
                    updated_at: '2026-12-15T08:00:00+07:00',
                },
            ];

            assert.equal(DEFAULT_LEAD_IDLE_DAYS, 3);
            const mine = selectIdleLeads(leads, {
                scope: 'MINE',
                currentUserId: 10,
                now,
                minIdleDays: 3,
            });
            assert.deepEqual(mine.map((x) => x.lead.id), [3, 2]);
            assert.equal(mine[0].idleDays, 5);
            assert.equal(mine[1].idleDays, 3);

            const team = selectIdleLeads(leads, {
                scope: 'TEAM',
                currentUserId: 10,
                now,
                minIdleDays: 3,
            });
            assert.deepEqual(team.map((x) => x.lead.id), [9, 3, 2]);
        });

        it('uses the newest timestamp in history even when entries are out of order', () => {
            const leads: InboxLeadRecord[] = [
                {
                    id: 11,
                    name: 'Lead co history moi',
                    type: 'LEAD',
                    lead_status: 'CONTACTED',
                    assigned_to_id: 10,
                    history: [
                        { timestamp: '2026-12-10T08:00:00+07:00', note: 'Cu' },
                        { date: '2026-12-25T08:00:00+07:00', note: 'Moi' },
                    ],
                },
            ];
            const res = selectIdleLeads(leads, {
                scope: 'MINE',
                currentUserId: 10,
                now,
                minIdleDays: 3,
            });
            assert.equal(res.length, 0);
        });
    });

    describe('selectOverdueDeliveryOrders', () => {
        it('excludes delivered, completed, cancelled, quotation, today, and missing delivery_date', () => {
            const orders: InboxOrderRecord[] = [
                { id: 1, order_code: 'SO-01', status: 'IN_PRODUCTION', delivery_date: '2026-12-20', assigned_to_id: 10 },
                { id: 2, order_code: 'SO-02', status: 'PARTIAL_DELIVERY', delivery_date: '2026-12-25', assigned_to_id: 10 },
                { id: 3, order_code: 'SO-03', status: 'IN_PRODUCTION', delivery_date: '2026-12-26', assigned_to_id: 10 },
                { id: 4, order_code: 'SO-04', status: 'IN_PRODUCTION', delivery_date: null, assigned_to_id: 10 },
                { id: 5, order_code: 'SO-05', status: 'DELIVERED', delivery_date: '2026-12-10', assigned_to_id: 10 },
                { id: 6, order_code: 'SO-06', status: 'COMPLETED', delivery_date: '2026-12-10', assigned_to_id: 10 },
                { id: 7, order_code: 'SO-07', status: 'CANCELLED', delivery_date: '2026-12-10', assigned_to_id: 10 },
                { id: 8, order_code: 'QT-08', status: 'QUOTATION', delivery_date: '2026-12-10', assigned_to_id: 10 },
                { id: 9, order_code: 'SO-09', status: 'SO_PENDING', delivery_date: '2026-12-22', assigned_to: { id: 20, full_name: 'Demo B' } },
            ];

            const mine = selectOverdueDeliveryOrders(orders, {
                scope: 'MINE',
                currentUserId: 10,
                now,
            });
            assert.deepEqual(mine.map((x) => x.order.id), [1, 2]);
            assert.equal(mine[0].overdueDays, 6);
            assert.equal(mine[1].overdueDays, 1);

            const team = selectOverdueDeliveryOrders(orders, {
                scope: 'TEAM',
                currentUserId: 10,
                now,
            });
            assert.deepEqual(team.map((x) => x.order.id), [1, 9, 2]);
            assert.equal(team[1].ownerName, 'Demo B');
        });
    });

    describe('selectOpenQuotations', () => {
        it('keeps only QUOTATION orders and sorts oldest first', () => {
            const orders: InboxOrderRecord[] = [
                { id: 1, order_code: 'BG-01', status: 'QUOTATION', order_date: '2026-12-20T10:00:00Z', total_amount: 5000000, assigned_to_id: 10 },
                { id: 2, order_code: 'SO-02', status: 'QUOTATION', order_date: '2026-12-15T10:00:00Z', total_amount: 1200000, assigned_to_id: 10 },
                { id: 3, order_code: 'SO-03', status: 'SO_PENDING', order_date: '2026-12-10T10:00:00Z', total_amount: 9000000, assigned_to_id: 10 },
                { id: 5, order_code: 'BG-05', status: 'SO_PENDING', assigned_to_id: 10 },
                { id: 4, order_code: 'BG-04', status: 'QUOTATION', order_date: '2026-12-12T10:00:00Z', total_amount: 3000000, assigned_to_id: 22 },
            ];

            const mine = selectOpenQuotations(orders, { scope: 'MINE', currentUserId: 10 });
            assert.deepEqual(mine.map((x) => x.order.order_code), ['SO-02', 'BG-01']);

            const team = selectOpenQuotations(orders, { scope: 'TEAM', currentUserId: 10 });
            assert.deepEqual(team.map((x) => x.order.order_code), ['BG-04', 'SO-02', 'BG-01']);
        });
    });

    describe('getSalesOrderStatusMeta', () => {
        it('reuses shared salesOrderStatus labels', () => {
            assert.equal(getSalesOrderStatusMeta('SO_CONFIRMED').label, 'Đã xác nhận');
            assert.equal(getSalesOrderStatusMeta('SO_PENDING').label, salesOrderStatus('SO_PENDING').label);
            assert.equal(getSalesOrderStatusMeta('PARTIAL_DELIVERY').label, salesOrderStatus('PARTIAL_DELIVERY').label);
            assert.equal(getSalesOrderStatusMeta('IN_PRODUCTION').label, salesOrderStatus('IN_PRODUCTION').label);
            assert.equal(getSalesOrderStatusMeta('').label, '-');
        });
    });
});
