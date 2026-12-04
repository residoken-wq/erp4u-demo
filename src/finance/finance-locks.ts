import { FindOptionsWhere, ObjectLiteral, Repository } from 'typeorm';

export function lockFinanceRow<T extends ObjectLiteral>(
    repo: Repository<T>, where: FindOptionsWhere<T>, transactional = true,
): Promise<T | null> {
    return repo.findOne({ where, ...(transactional ? { lock: { mode: 'pessimistic_write' } } : {}) });
}

export async function lockFinanceRows<T extends ObjectLiteral & { id: number }>(
    repo: Repository<T>, keys: FindOptionsWhere<T>[], transactional = true,
): Promise<T[]> {
    const candidates = await Promise.all(keys.map(where => repo.findOne({ where })));
    const ordered = keys.map((where, index) => ({ where, row: candidates[index] }))
        .filter(candidate => candidate.row)
        .sort((a, b) => a.row!.id - b.row!.id);
    const rows: T[] = [];
    for (const { where, row } of ordered) {
        const identity = { ...where, id: row!.id } as FindOptionsWhere<T>;
        const locked = transactional ? await lockFinanceRow(repo, identity) : row;
        if (locked) rows.push(locked);
    }
    return rows;
}
