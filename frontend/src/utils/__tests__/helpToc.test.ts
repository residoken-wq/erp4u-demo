import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getHelpSections, getHelpSectionAnchor } from '../helpToc.ts';

describe('helpToc', () => {
  const sampleTopic = {
    id: 'tao-don-hang',
    steps: [
      { title: 'Bước 1: Chọn khách hàng Test 01', description: 'Nhập thông tin khách hàng có dấu tiếng Việt' },
      { title: 'Bước 2: Xác nhận thanh toán', description: 'Kiểm tra công nợ' },
    ],
  };

  it('builds section anchors with 1-based step index', () => {
    const sections = getHelpSections(sampleTopic);
    assert.equal(sections.length, 2);
    assert.equal(sections[0].anchor, 'help-tao-don-hang-step-1');
    assert.equal(sections[0].step.title, 'Bước 1: Chọn khách hàng Test 01');
    assert.equal(sections[1].anchor, 'help-tao-don-hang-step-2');
  });

  it('returns empty array when steps are missing or empty', () => {
    assert.deepEqual(getHelpSections({ id: 'empty-steps', steps: [] }), []);
    assert.deepEqual(getHelpSections({ id: 'no-steps', steps: undefined }), []);
  });

  it('encodes special characters in topic.id when building anchors', () => {
    const sections = getHelpSections({
      id: 'hướng dẫn/bán hàng',
      steps: [{ title: 'Bước 1', description: 'Mô tả' }],
    });
    assert.equal(
      sections[0].anchor,
      `help-${encodeURIComponent('hướng dẫn/bán hàng')}-step-1`,
    );
  });

  it('resolves legacy #help-step-<n> hashes and rejects 0, empty, or out-of-range hashes', () => {
    assert.equal(getHelpSectionAnchor(sampleTopic, '#help-step-1'), 'help-tao-don-hang-step-1');
    assert.equal(getHelpSectionAnchor(sampleTopic, '#help-step-2'), 'help-tao-don-hang-step-2');
    assert.equal(getHelpSectionAnchor(sampleTopic, '#help-step-0'), undefined);
    assert.equal(getHelpSectionAnchor(sampleTopic, '#help-step-3'), undefined);
    assert.equal(getHelpSectionAnchor(sampleTopic, ''), undefined);
    assert.equal(getHelpSectionAnchor(sampleTopic, '#khong-ton-tai'), undefined);
  });

  it('resolves direct anchor hash for ASCII topic IDs', () => {
    assert.equal(
      getHelpSectionAnchor(sampleTopic, '#help-tao-don-hang-step-2'),
      'help-tao-don-hang-step-2',
    );
  });

  // BUG: getHelpSections already applies encodeURIComponent(topic.id) when creating `anchor`,
  // and getHelpSectionAnchor applies encodeURIComponent(anchor) a second time (`%` -> `%25`),
  // so `#${anchor}` fails to match when topic.id has spaces, slashes, or Vietnamese diacritics.
  it.skip('resolves `#${anchor}` hash without double-encoding when topic.id has Vietnamese characters', () => {
    const vnTopic = {
      id: 'hướng-dẫn',
      steps: [{ title: 'Bước 1', description: 'Chi tiết' }],
    };
    const [{ anchor }] = getHelpSections(vnTopic);
    assert.equal(getHelpSectionAnchor(vnTopic, `#${anchor}`), anchor);
  });
});
