import { parseScenarioOptions, runScenarios } from './demo-scenarios';
import { demoScenarios } from './demo-scenarios/registry';

async function main() {
  const args = process.argv.slice(2);
  const options = parseScenarioOptions(args);
  console.log(`[demo:seed-scenarios] schema=${options.tenant.schema} dry-run=${options.dryRun}`);
  const report = await runScenarios(options, demoScenarios, async run => {
    await import('dotenv/config');
    parseScenarioOptions(args); // Recheck production mode after loading runtime config.
    const { withScenarioServices } = await import('./demo-scenarios/application');
    return withScenarioServices(run);
  });
  for (const { code, title, status, reason } of report) {
    console.log(`${code} ${title}: ${status}${reason ? ` (${reason})` : ''}`);
  }
  if (report.some(row => row.status === 'failed')) process.exitCode = 1;
}

main().catch(error => {
  console.error(`[demo:seed-scenarios] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
