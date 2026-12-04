import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildManifest, loadManifest, parseArticles, parseCsv, renderMarkdown } from '../kh-manifest.mjs';

const metadata = { date: '2026-11-30', sha: '0000000' };

test('đọc CSV có BOM, ô rỗng, dấu phẩy và dòng mới trong ô có trích dẫn', () => {
  assert.deepEqual(parseCsv('\uFEFFid,notes,extra\r\n,"A, ""B""\r\nC",'), [
    { id: '', notes: 'A, "B"\r\nC', extra: '' },
  ]);
  assert.throws(() => parseCsv('id,status\n.Value'), /Dòng CSV 2/);
});

test('phân biệt độ phủ review với phê duyệt gate, đếm ảnh và đối chiếu danh mục', () => {
  const articles = parseArticles(`
    export const TOPICS: HelpTopic[] = [
      { id: 'GS-001', status: 'approved', steps: [{ image: '/pilot.webp' }] },
      { id: 'SAL-006', status: "review", steps: [
        // TODO(KH-014 screenshot)
        { id: 'not-an-article', status: 'approved', title: 'image: not a field }' },
      ] },
      { id: 'PRD-001', status: 'draft' },
      { id: 'legacy' },
    ];
  `);
  const coverage = parseCsv(`candidate_id,priority,article_ids,accepted_article_ids,gap_status
GS-001,P0,GS-001,GS-001,review
SAL-006,P0,legacy;SAL-006,,review
PRD-001,P0,PRD-001,,missing
COR-001,P0,,,unsupported
HR-001,P1,,,cloud-only
IND-001,P2,,,deferred`);
  const manifest = buildManifest(articles, coverage, [{ id: 'GS-001' }, { id: 'obsolete' }], metadata);
  assert.equal(manifest.totalArticles, 4);
  assert.equal(manifest.byPrefix.GS.approved, 1);
  assert.equal(manifest.byPrefix.SAL.review, 1);
  assert.equal(manifest.byPrefix.PRD.draft, 1);
  assert.equal(manifest.byPrefix['khác']['không trạng thái'], 1);
  assert.deepEqual(manifest.screenshots, { missing: 1, articlesWithImage: 1 });
  assert.equal(manifest.phases.P0.percentage, 66.67);
  assert.deepEqual(manifest.phases.P0.excluded.unsupported, ['COR-001']);
  assert.deepEqual(manifest.phases.P1.excluded['cloud-only'], ['HR-001']);
  assert.deepEqual(manifest.phases.P2.excluded.deferred, ['IND-001']);
  assert.equal(manifest.phases.P2.percentage, null);
  assert.deepEqual(manifest.gates.G1.pending, ['SAL-006', 'PRD-001']);
  assert.deepEqual(manifest.gates['KH-027'].pending, ['SAL-006', 'PRD-001']);
  assert.deepEqual(manifest.inventory.inventoryOnly, ['obsolete']);
  assert.match(renderMarkdown(manifest), /Điều kiện còn thiếu cho từng gate/);
});

test('tạo bản kê từ dữ liệu hiện tại của repo', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const manifest = loadManifest(root, metadata);
  assert.ok(manifest.totalArticles > 0);
  assert.equal(manifest.gates.G1.articles, 3);
  assert.ok(manifest.phases.P0.total > 0);
});
