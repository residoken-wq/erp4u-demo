import { Scenario } from './index';
import { HrScenarioContext, hrScenario } from './hr';
import { OperationsScenarioContext, operationsScenario } from './operations';
import { PeriodCloseContext, periodCloseScenario } from './period-close';
import { ReturnScenarioContext, returnScenarios } from './returns';
import { salesScenarios } from './sales';
import { supplyScenarios } from './supply';

export type DemoScenarioContext = ReturnScenarioContext & PeriodCloseContext & HrScenarioContext & OperationsScenarioContext;

export const demoScenarios: readonly Scenario<DemoScenarioContext>[] = [
  ...salesScenarios, ...supplyScenarios, ...returnScenarios, hrScenario, operationsScenario, periodCloseScenario,
];
