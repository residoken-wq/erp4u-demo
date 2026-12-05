import { TenantContext } from '../../../common/tenancy/tenant-context';
import { resolveTenantContext } from '../demo-enforce.seed';

export interface Scenario<Context> {
  code: string;
  title: string;
  /** Chỉ chạy khi được liệt kê tường minh trong --only (vd. khoá kỳ, ảnh hưởng toàn schema). */
  optIn?: boolean;
  run(ctx: Context): Promise<'created' | 'skipped'>;
}

export interface ScenarioOptions {
  tenant: TenantContext;
  dryRun: boolean;
  only?: string[];
}

export function parseScenarioOptions(
  args: string[],
  nodeEnv = process.env.NODE_ENV,
): ScenarioOptions {
  let tenant: string | undefined;
  let only: string[] | undefined;
  const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flags.has(flag)) throw new Error(`Tham số bị lặp: ${flag}`);
    flags.add(flag);
    switch (flag) {
      case '--tenant':
      case '--only': {
        const value = args[++i];
        if (!value || value.startsWith('--')) throw new Error(`Thiếu giá trị cho ${flag}`);
        if (flag === '--tenant') tenant = value;
        else only = value.split(',').map(code => code.trim());
        break;
      }
      case '--dry-run':
      case '--allow-non-demo':
      case '--allow-production':
        break;
      default:
        throw new Error(`Tham số không hợp lệ: ${flag}`);
    }
  }

  const context = resolveTenantContext(tenant);
  if (!['demo', 'tenant_demo'].includes(context.schema) && !flags.has('--allow-non-demo')) {
    throw new Error(`Schema ${context.schema} cần cờ --allow-non-demo.`);
  }
  if (nodeEnv?.trim().toLowerCase() === 'production' && !flags.has('--allow-production')) {
    throw new Error('NODE_ENV=production cần cờ --allow-production.');
  }
  return { tenant: context, only, dryRun: flags.has('--dry-run') };
}

export interface ScenarioReport {
  code: string;
  title: string;
  status: 'created' | 'skipped' | 'failed' | 'planned';
  reason?: string;
}

export async function runScenarios<Context>(
  options: ScenarioOptions,
  scenarios: readonly Scenario<Context>[],
  withContext: (run: (ctx: Context) => Promise<ScenarioReport[]>) => Promise<ScenarioReport[]>,
): Promise<ScenarioReport[]> {
  for (const code of options.only ?? []) {
    if (!scenarios.some(scenario => scenario.code === code)) {
      throw new Error(`Kịch bản chưa hỗ trợ: ${code}`);
    }
  }
  const selected = scenarios.filter(scenario => options.only
    ? options.only.includes(scenario.code)
    : !scenario.optIn);
  // Period close must follow all workflows, including future registry entries.
  selected.sort((a, b) => Number(a.code === 'S08') - Number(b.code === 'S08'));
  if (options.dryRun) {
    return selected.map(({ code, title }) => ({ code, title, status: 'planned' }));
  }

  return TenantContext.run(options.tenant, () => withContext(async ctx => {
    const report: ScenarioReport[] = [];
    for (const { code, title, run } of selected) {
      try {
        const status = await run(ctx);
        report.push({ code, title, status, reason: status === 'skipped' ? 'đã có' : undefined });
      } catch (error) {
        // TypeORM messages can include query details. Report the DB error code only.
        const reason = error?.driverError ? `Postgres ${error.driverError.code || 'error'}`
          : error instanceof Error ? error.message : String(error);
        report.push({ code, title, status: 'failed', reason });
      }
    }
    return report;
  }));
}
