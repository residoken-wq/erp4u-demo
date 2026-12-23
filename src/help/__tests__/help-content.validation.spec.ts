import { HelpArticleRecord, KnowledgeVideoRecord } from '../help-content.types';
import { validateHelpArticle, validateKnowledgeVideo } from '../help-content.validation';

function makeValidArticle(overrides: Partial<HelpArticleRecord> = {}): HelpArticleRecord {
  return {
    id: 'SAL-001',
    title: 'Tạo đơn bán hàng mới',
    category: 'SALES',
    categoryName: 'Bán hàng & CRM',
    tags: ['Đơn hàng', 'Bán hàng'],
    summary: 'Hướng dẫn lập đơn bán hàng chuẩn.',
    estimatedReadTime: '5 phút',
    updatedAt: '23/12/2026',
    packages: ['CORE', 'SALES'],
    permissions: [{ module: 'SALES', action: 'create' }],
    steps: [
      {
        title: 'Mở màn hình đơn hàng',
        description: 'Nhập <token> hoặc chọn khách hàng mẫu để bắt đầu.',
      },
    ],
    relatedTopics: ['SAL-002'],
    ...overrides,
  };
}

function makeValidVideo(overrides: Partial<KnowledgeVideoRecord> = {}): KnowledgeVideoRecord {
  return {
    id: 'video-sales-order',
    title: 'Video tạo đơn bán hàng',
    category: 'SALES',
    categoryName: 'Bán hàng & CRM',
    description: 'Thao tác chi tiết tạo đơn bán hàng.',
    youtubeId: 'dQw4w9WgXcQ',
    duration: '04:20',
    level: 'Cơ bản',
    keySteps: ['Chọn khách hàng', 'Thêm sản phẩm'],
    topicId: 'SAL-001',
    ...overrides,
  };
}

describe('help-content.validation', () => {
  const ctx = { knownIds: new Set(['SAL-001', 'SAL-002', 'designs-guide']) };

  it('accepts valid articles and videos (including angle-bracket placeholders like <token>)', () => {
    expect(validateHelpArticle(makeValidArticle(), ctx)).toEqual([]);
    expect(validateHelpArticle(makeValidArticle({ id: 'designs-guide', relatedTopics: [] }), ctx)).toEqual([]);
    expect(validateKnowledgeVideo(makeValidVideo(), ctx)).toEqual([]);
  });

  describe('step tables', () => {
    const table = { caption: 'Quyền', columns: ['Thao tác', 'Điều kiện'], rows: [['Xem', 'Đọc']] };
    function validate(value: unknown) {
      const article = makeValidArticle({
        steps: [{ title: 'Quyền', description: 'Chi tiết', table: value as typeof table }],
      });
      return validateHelpArticle(article, ctx);
    }

    it('accepts rectangular text tables', () => {
      expect(validate(table)).toEqual([]);
    });

    it('reports the row with the wrong number of cells', () => {
      expect(validate({ ...table, rows: [['Xem']] })).toEqual([
        expect.stringContaining('steps[0].table.rows[0]'),
      ]);
    });

    it.each([
      { columns: [] }, { columns: Array(9).fill('X') }, { rows: Array(101).fill(['A', 'B']) },
      { rows: [[null, 'B']] }, { rows: [['A', '<script']] }, { caption: '<SCRIPT>' },
    ])('rejects invalid table data %#', (fields) => {
      expect(validate({ ...table, ...fields }).length).toBeGreaterThan(0);
    });
  });

  it('rejects invalid article and video IDs', () => {
    for (const badId of ['', 'bad id', 'A-1', 'UNKNOWN', '../etc']) {
      const articleErrors = validateHelpArticle(makeValidArticle({ id: badId }), ctx);
      expect(articleErrors.length).toBeGreaterThan(0);

      const videoErrors = validateKnowledgeVideo(makeValidVideo({ id: badId }), ctx);
      expect(videoErrors.length).toBeGreaterThan(0);
    }
  });

  it('rejects non-existent permission module, invalid action, and unknown package', () => {
    const errors = validateHelpArticle(
      makeValidArticle({
        packages: ['NOT_A_PACKAGE'],
        permissions: [{ module: 'DESIGN', action: 'view' }],
      }),
      ctx,
    );
    expect(errors.some((e) => e.includes('packages[0]'))).toBe(true);
    expect(errors.some((e) => e.includes('permissions[0].module'))).toBe(true);
  });

  it('rejects invalid youtubeId', () => {
    const articleErrors = validateHelpArticle(makeValidArticle({ youtubeId: 'short' }), ctx);
    expect(articleErrors.some((e) => e.includes('youtubeId'))).toBe(true);

    const videoErrors = validateKnowledgeVideo(
      makeValidVideo({ youtubeId: 'invalid!id123' }),
      ctx,
    );
    expect(videoErrors.some((e) => e.includes('youtubeId'))).toBe(true);
  });

  it('rejects related/relatedTopics/topicId pointing to unknown IDs', () => {
    const articleErrors = validateHelpArticle(
      makeValidArticle({
        related: ['SAL-999'],
        relatedTopics: ['MISSING-001'],
      }),
      ctx,
    );
    expect(articleErrors.some((e) => e.includes('SAL-999'))).toBe(true);
    expect(articleErrors.some((e) => e.includes('MISSING-001'))).toBe(true);

    const videoErrors = validateKnowledgeVideo(
      makeValidVideo({ topicId: 'MISSING-002' }),
      ctx,
    );
    expect(videoErrors.some((e) => e.includes('MISSING-002'))).toBe(true);
  });

  it('rejects HTML/<script> tags and non-string step description (e.g. ReactNode)', () => {
    const scriptErrors = validateHelpArticle(
      makeValidArticle({
        summary: 'Hello <script>alert(1)</script>',
        steps: [
          {
            title: 'Bước 1',
            description: '<img src=x onerror=alert(1)>',
          },
        ],
      }),
      ctx,
    );
    expect(scriptErrors.some((e) => e.includes('summary') && e.includes('script'))).toBe(true);
    expect(scriptErrors.some((e) => e.includes('steps[0].description') && e.includes('script'))).toBe(
      true,
    );

    const reactNodeErrors = validateHelpArticle(
      makeValidArticle({
        steps: [
          {
            title: 'Bảng quyền',
            description: { $$typeof: Symbol.for('react.element'), type: 'div', props: {} } as any,
          },
        ],
      }),
      ctx,
    );
    expect(
      reactNodeErrors.some((e) => e.includes('steps[0].description') && e.includes('chuỗi văn bản')),
    ).toBe(true);
  });
});
