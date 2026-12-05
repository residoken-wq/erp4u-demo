import { Scenario } from './index';
import { PeriodCloseContext, periodCloseScenario } from './period-close';
import { ReturnScenarioContext, returnScenarios } from './returns';
import { salesScenarios } from './sales';
import { supplyScenarios } from './supply';

export type DemoScenarioContext = ReturnScenarioContext & PeriodCloseContext;

export const demoScenarios: readonly Scenario<DemoScenarioContext>[] = [
  ...salesScenarios, ...supplyScenarios, ...returnScenarios, periodCloseScenario,
];
