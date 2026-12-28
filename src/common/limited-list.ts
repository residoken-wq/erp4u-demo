import type { FindOptionsOrder, FindOptionsWhere, Repository } from 'typeorm';

export const LIST_LIMIT = 500;

export function limitedList<T>(items: T[], total: number) {
    return { items, total, limit: LIST_LIMIT, truncated: items.length < total };
}

export const newestFirst = { created_at: 'DESC', id: 'DESC' } as const;

// Keep all open rows and fill only the remaining slots with recent history.
export async function listWithOpenRows<T extends { created_at: Date; id: number }>(
    repo: Repository<T>,
    openWhere: FindOptionsWhere<T>,
    historyWhere: FindOptionsWhere<T>,
    relations: string[] = [],
) {
    const open = await repo.find({ where: openWhere, relations });
    const take = LIST_LIMIT - open.length;
    const [history, count] = take > 0
        ? await repo.findAndCount({ where: historyWhere, relations, take, order: newestFirst as FindOptionsOrder<T> })
        : [[], await repo.count({ where: historyWhere })] as const;
    const items = [...open, ...history].sort((a, b) =>
        b.created_at.getTime() - a.created_at.getTime() || b.id - a.id);
    return limitedList(items, open.length + count);
}
