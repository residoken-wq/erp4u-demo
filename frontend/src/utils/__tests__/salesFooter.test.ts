import assert from 'node:assert/strict'
import test from 'node:test'
import { splitSalesFooter } from '../salesFooter.ts'

test('four desktop buttons fit without a menu', () => {
    const actions = ['copy', 'history']
    assert.deepEqual(splitSalesFooter(actions, 2, false), { visible: actions, menu: [] })
})

test('reserve a desktop button for overflow and preserve action order', () => {
    const actions = ['book', 'copy', 'cancel', 'delete']
    for (const count of [1, 2, 3]) {
        const { visible, menu } = splitSalesFooter(actions, count, false)
        assert.equal(count + visible.length + 1, 4)
        assert.deepEqual([...visible, ...menu], actions)
    }
})

test('mobile keeps secondary actions in the menu', () => {
    assert.deepEqual(splitSalesFooter(['copy'], 2, true), { visible: [], menu: ['copy'] })
    assert.deepEqual(splitSalesFooter([], 1, true), { visible: [], menu: [] })
})
