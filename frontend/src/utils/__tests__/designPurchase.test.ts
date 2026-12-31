import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesignSelection, designOrders } from '../designPurchase.ts';

const line = { id: 7, description: 'Gia công IN', quantity: 5 };
const first = { id: 2, type: 'OUTSOURCING', status: 'DRAFT', items: [line, { id: 9 }] };
const second = { ...first, id: 1, status: 'SENT', items: [{ id: 5, material: { name: 'Gia công in' } }] };

test('keep order and all lines of eligible POs, with description before product or material', () => {
    const third = { ...first, id: 3, items: [{ product: { name: 'Gia công in' } }] };
    assert.deepEqual(designOrders([first, { ...first, type: 'MATERIAL' }, second,
        { ...first, status: 'DELIVERED' }, { ...third, items: [{ ...third.items[0], description: 'khác' }] },
        third]), [first, second, third]);
});

test('match detail by id, preserve list defaults and retry missing line', async () => {
    const loader = createDesignSelection();
    const events: any[] = [];
    const choose = (detail: any) => loader.load(first, line, async () => detail,
        async id => ({ id }), (po, item, design) => events.push([po.pfo, item, design]), () => events.push('error'));
    await choose({ id: 2, items: [] });
    await choose({ id: 2, pfo: { id: 4 }, items: [{ id: 9 }, { id: 7, quantity: 99, design_order_id: 6 }] });
    assert.deepEqual(events, ['error', [{ id: 4 }, { ...line, design_order_id: 6 }, { id: 6 }]]);
});

test('optional design failure allows manual work and offers retry', async () => {
    const events: number[] = [];
    await createDesignSelection().load(first, line,
        async () => ({ id: 2, items: [{ id: 7, design_order_id: 4 }] }),
        async () => { throw Error(); }, (_, item) => events.push(item.id), () => events.push(-1));
    assert.deepEqual(events, [7, -1]);
});

test('late PO success, failure and late design cannot replace the latest selection', async () => {
    const loader = createDesignSelection();
    const events: number[] = [];
    const apply = (po: any) => events.push(po.id);
    const fail = () => events.push(-1);
    let resolvePO!: (value: any) => void;
    let resolveDesign!: (value: any) => void;
    const late = new Promise(resolve => { resolvePO = resolve; });
    const design = new Promise(resolve => { resolveDesign = resolve; });
    const old = loader.load(first, line, () => late, undefined, apply, fail);
    const pending = loader.load(first, line, async () => ({ id: 2, items: [{ id: 7, design_order_id: 4 }] }),
        () => design, apply, fail);
    await Promise.resolve();
    const stale = loader.load(first, line, async () => { throw Error(); }, undefined, apply, fail);
    await loader.load(second, second.items[0], async () => second, undefined, apply, fail);
    resolvePO(first);
    resolveDesign({ id: 4 });
    await Promise.all([old, pending, stale]);
    assert.deepEqual(events, [1]);
});
