import { SeedPosShiftCostFormulaPermissions1795318800000 } from '../migrations/1795318800000-SeedPosShiftCostFormulaPermissions';

type Call = { sql: string; params?: any[] };

const capture = () => {
  const calls: Call[] = [];
  const qr = {
    query: async (sql: string, params?: any[]) => {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      return [];
    },
  } as any;
  return { calls, qr };
};

describe('Migration 1795318800000 (SeedPosShiftCostFormulaPermissions)', () => {
  it('up: cấp POS_SHIFT cho Thu ngân/Quản lý bán hàng/Kinh doanh và COST_FORMULA xem/sửa cho Quản trị/Kế toán', async () => {
    const { calls, qr } = capture();
    await new SeedPosShiftCostFormulaPermissions1795318800000().up(qr);

    expect(calls).toHaveLength(6);
    const [posInsert, posUpdate, retInsert, retUpdate, cfInsert, cfUpdate] = calls;

    expect(posInsert.params).toEqual(['POS_SHIFT', ['Thu ngân', 'Quản lý bán hàng', 'Kinh doanh']]);
    expect(posInsert.sql).toContain('INSERT INTO "group_permissions"');
    expect(posInsert.sql).toContain('SELECT $1::varchar, true, true, true, false, false, ug.id');
    expect(posInsert.sql).toContain('ug.name = ANY($2::varchar[])');
    expect(posInsert.sql).toContain('NOT EXISTS');
    expect(posUpdate.sql).toContain('"can_view" = true, "can_create" = true, "can_update" = true');
    expect(posUpdate.sql).not.toContain('can_delete');

    expect(retInsert.params).toEqual(['POS_RETURN', ['Thu ngân', 'Quản lý bán hàng', 'Kinh doanh']]);
    expect(retInsert.sql).toContain('SELECT $1::varchar, true, true, false, false, false, ug.id');
    expect(retUpdate.sql).toContain('SET "can_view" = true, "can_create" = true FROM');

    expect(cfInsert.params).toEqual(['COST_FORMULA', ['Quản trị', 'Kế toán']]);
    expect(cfInsert.sql).toContain('SELECT $1::varchar, true, false, true, false, false, ug.id');
    expect(cfUpdate.sql).toContain('SET "can_view" = true, "can_update" = true FROM');
    expect(cfUpdate.sql).not.toContain('can_create');
  });

  it('down: tắt lại cờ đã cấp, không đụng nhóm Quản trị, không xoá dòng', async () => {
    const { calls, qr } = capture();
    await new SeedPosShiftCostFormulaPermissions1795318800000().down(qr);

    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.sql.startsWith('UPDATE "group_permissions"'))).toBe(true);
    expect(calls[0].params).toEqual(['POS_SHIFT', ['Thu ngân', 'Quản lý bán hàng', 'Kinh doanh']]);
    expect(calls[1].params).toEqual(['POS_RETURN', ['Thu ngân', 'Quản lý bán hàng', 'Kinh doanh']]);
    expect(calls[2].params).toEqual(['COST_FORMULA', ['Kế toán']]);
  });
});
