import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileFunction } from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import dayjs = require('dayjs');
import { toBusinessDate } from '../../common/business-date';
import type { SalesPageQuery } from '../sales-page';

// tsconfig CommonJS của BE không hỗ trợ import có đuôi .ts như các hàm FE.
function frontend(file: string, dependencies: Record<string, unknown>) {
    const filename = join(__dirname, '../../../frontend/src/utils', file);
    const { outputText } = transpileModule(readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2021, esModuleInterop: true },
    });
    const exports: Record<string, any> = {};
    compileFunction(outputText, ['exports', 'require'], { filename })(exports,
        (name: string) => dependencies[name] ?? require(name));
    return exports;
}

const filters = frontend('salesOrderFilters.ts', { './salesOrderStatus.ts': frontend('salesOrderStatus.ts', {}) });
const { calculateSalesKpiMetrics } = frontend('salesKpi.ts', { './salesOrderFilters.ts': filters });

export function salesPageFrontend(orders: any[], filter: SalesPageQuery) {
    // CI có thể dùng UTC. Đưa ngày lịch hiển thị tại Việt Nam cho dayjs.
    const rows = orders.map(o => ({ ...o, order_date: toBusinessDate(o.order_date) }));
    const matches = filters.searchOrders(rows, filter.q, [
        filter.from ? dayjs(filter.from) : null, filter.to ? dayjs(filter.to) : null,
    ]);
    const groups = filters.countGroups(matches);
    const selected = filters.filterOrders(matches, filter.group, filter.status, filter.source);
    const kpi = calculateSalesKpiMetrics(selected, groups.find(g => g.value === 'PROCESSING').count);
    return { groups, kpi, total: selected.length, ids: selected.map(o => o.id) };
}
