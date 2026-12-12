import { ConflictException } from '@nestjs/common';
import {
  assertCatalogDeletable,
  catalogActorFromRequest,
  catalogReasonFrom,
  findCatalogReferences,
  logCatalogAction,
  parseIncludeInactive,
} from '../catalog-delete.util';

describe('catalog-delete.util (DEL-SOFT)', () => {
  function managerWith(counts: Record<string, number | Error>) {
    const logRepo = { create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) };
    const manager: any = {
      getRepository: jest.fn((name: string) => {
        if (name === 'ActivityLog') return logRepo;
        const v = counts[name];
        if (v instanceof Error) throw v;
        return { count: jest.fn().mockResolvedValue(v ?? 0) };
      }),
    };
    return { manager, logRepo };
  }

  it('đếm tham chiếu và chỉ trả các bảng có dữ liệu', async () => {
    const { manager } = managerWith({ A: 2, B: 0 });
    const refs = await findCatalogReferences(manager, [
      { entity: 'A', where: { x: 1 }, label: 'chứng từ A' },
      { entity: 'B', where: { x: 1 }, label: 'chứng từ B' },
    ]);
    expect(refs).toEqual(['chứng từ A']);
  });

  it('bỏ qua entity chưa đăng ký metadata (module tắt)', async () => {
    const missing = new Error('No metadata for "Ghost" was found.');
    missing.name = 'EntityMetadataNotFoundError';
    const { manager } = managerWith({ Ghost: missing });
    await expect(
      findCatalogReferences(manager, [{ entity: 'Ghost', where: {}, label: 'x' }]),
    ).resolves.toEqual([]);
  });

  it('lỗi truy vấn khác vẫn được ném ra (không cho xoá mù)', async () => {
    const { manager } = managerWith({ A: new Error('db down') });
    await expect(findCatalogReferences(manager, [{ entity: 'A', where: {}, label: 'x' }])).rejects.toThrow('db down');
  });

  it('assertCatalogDeletable ném 409 gộp nhãn, không trùng nhãn', async () => {
    const { manager } = managerWith({ A: 1, B: 4, C: 1 });
    const err: any = await assertCatalogDeletable(manager, 'Kho K1', [
      { entity: 'A', where: {}, label: 'phiếu kho' },
      { entity: 'B', where: {}, label: 'phiếu kho' },
      { entity: 'C', where: {}, label: 'tồn kho' },
    ]).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ statusCode: 409, code: 'CATALOG_IN_USE' });
    expect(err.message).toBe('Kho K1 đã phát sinh phiếu kho, tồn kho nên không thể xoá. Hãy dùng "Ngừng sử dụng" để ẩn khỏi danh sách.');
  });

  it('logCatalogAction cắt lý do 500 ký tự và lưu actor', async () => {
    const { manager, logRepo } = managerWith({});
    await logCatalogAction(manager, { id: 3, username: 'user.test03', full_name: null }, {
      action: 'DEACTIVATE',
      module: 'SALES',
      entityId: 9,
      description: 'Ngừng sử dụng khách hàng KH-9',
      reason: `  ${'x'.repeat(600)}  `,
    });
    const saved = logRepo.save.mock.calls[0][0];
    expect(saved).toMatchObject({ user_id: 3, username: 'user.test03', action: 'DEACTIVATE', entity_id: '9' });
    expect(saved.details.reason).toHaveLength(500);
  });

  it('logCatalogAction không có actor vẫn ghi với user null', async () => {
    const { manager, logRepo } = managerWith({});
    await logCatalogAction(manager, null, { action: 'DELETE', module: 'X', entityId: 1, description: 'Xoá' });
    expect(logRepo.save).toHaveBeenCalledWith(expect.objectContaining({ user_id: null, description: 'Xoá', details: { reason: null } }));
  });

  it('parse tham số và người thao tác', () => {
    expect(parseIncludeInactive('true')).toBe(true);
    expect(parseIncludeInactive('1')).toBe(true);
    expect(parseIncludeInactive(undefined)).toBe(false);
    expect(parseIncludeInactive('false')).toBe(false);
    expect(catalogActorFromRequest({ user: { userId: 4, username: 'u4' } })).toEqual({ id: 4, username: 'u4', full_name: null });
    expect(catalogActorFromRequest({})).toBeNull();
    expect(catalogReasonFrom({ reason: '  lý do  ' })).toBe('lý do');
    expect(catalogReasonFrom({}, { reason: 'q' })).toBe('q');
    expect(catalogReasonFrom({ reason: '   ' })).toBeNull();
  });
});
