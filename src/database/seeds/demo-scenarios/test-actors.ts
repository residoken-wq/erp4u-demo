import { EntityManager } from 'typeorm';
import { UserGroup } from '../../../users/entities/user-group.entity';
import { User } from '../../../users/entities/user.entity';

export async function ensureScenarioActors(manager: EntityManager, marker: string, names: string[]) {
  return manager.transaction(async tx => {
    const groups = tx.getRepository(UserGroup);
    const users = tx.getRepository(User);
    const name = `${marker} Test`;
    const group = await groups.findOneBy({ name }) ?? await groups.save({ name });
    if (await users.existsBy({ group_id: group.id, is_active: true })) {
      throw new Error(`Nhóm ${name} có tài khoản đang hoạt động.`);
    }
    const actors: User[] = [];
    for (const [index, full_name] of names.entries()) {
      const username = `${marker.toLowerCase()}-test-${index + 1}`;
      const actor = await users.findOneBy({ username }) ?? await users.save({
        username, full_name, group_id: group.id, password: '!disabled', is_active: false,
      });
      if (actor.is_active || actor.group_id !== group.id) {
        throw new Error(`Tài khoản thao tác ${marker} chưa được cấu hình đúng.`);
      }
      actors.push(actor);
    }
    return actors;
  });
}
