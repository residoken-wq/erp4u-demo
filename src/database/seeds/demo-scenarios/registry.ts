import { Scenario } from './index';
import { HrScenarioContext, hrScenario } from './hr';
import { OperationsScenarioContext, operationsScenario } from './operations';
import { PeriodCloseContext, periodCloseScenario } from './period-close';
import { ReturnScenarioContext, returnScenarios } from './returns';
import { ShowcaseScenarioContext, showcaseScenario } from './showcase';
import { showcaseS12Scenario } from './showcase-s12';
import { salesScenarios } from './sales';
import { supplyScenarios } from './supply';

export type DemoScenarioContext = ReturnScenarioContext & PeriodCloseContext & HrScenarioContext &
  OperationsScenarioContext & ShowcaseScenarioContext;

export const demoScenarios: readonly Scenario<DemoScenarioContext>[] = [
  ...salesScenarios, ...supplyScenarios, ...returnScenarios, hrScenario, operationsScenario,
  showcaseScenario, showcaseS12Scenario, periodCloseScenario,
];
