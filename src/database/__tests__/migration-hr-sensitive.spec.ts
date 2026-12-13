import { GrantHrSensitiveView1795418820000 } from '../migrations/1795418820000-GrantHrSensitiveView';

describe('GrantHrSensitiveView1795418820000', () => {
  it('grants HR_SENSITIVE:view only to HR managers and the admin group, without duplicates', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    await new GrantHrSensitiveView1795418820000().up({ query } as any);

    expect(query).toHaveBeenCalledTimes(2);
    const [update, insert] = query.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' '));

    for (const sql of [update, insert]) {
      expect(sql).toContain(`ug.name = 'Quản trị'`);
      expect(sql).toContain(`hr.module_code = 'HR' AND hr.can_view = true AND hr.can_update = true`);
      expect(sql).not.toContain('"public".');
    }
    expect(update).toContain(`SET "can_view" = true`);
    expect(update).toContain(`gp.can_view = false AND gp.can_create = false AND gp.can_update = false AND gp.can_delete = false`);
    expect(insert).toContain(`SELECT 'HR_SENSITIVE', true, false, false, false, false, t.id`);
    expect(insert).toContain(`NOT EXISTS ( SELECT 1 FROM "group_permissions" p WHERE p.group_id = t.id AND p.module_code = 'HR_SENSITIVE' )`);
  });
});
