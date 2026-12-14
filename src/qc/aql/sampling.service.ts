import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AQL_VALUES,
  CODE_LETTERS,
  CodeLetter,
  INSPECTION_LEVELS,
  InspectionLevel,
  LOT_SIZE_TABLE,
  SINGLE_SAMPLING_TABLES,
  SamplingTable,
  SWITCH_STATES,
  SwitchState,
} from './sampling-tables';

const DEFECT_LABELS = {
  critical: 'Lỗi nghiêm trọng',
  major: 'Lỗi nặng',
  minor: 'Lỗi nhẹ',
} as const;
type Severity = keyof typeof DEFECT_LABELS;
type DefectCounts = Record<Severity, number>;
const SEVERITIES = ['critical', 'major', 'minor'] as const;

export interface SamplingRequest {
  lotQty: number;
  level: InspectionLevel;
  aql: Record<Severity, number>;
  switchState?: SwitchState;
}

interface SeverityPlan {
  sampleSize: number;
  ac: number;
  re: number;
}

export interface SamplingPlan {
  codeLetter: CodeLetter;
  sampleSize: number;
  plans: Record<Severity, SeverityPlan>;
  fullInspection?: true;
}

function planForSeverity(
  table: SamplingTable,
  codeLetter: CodeLetter,
  lotQty: number,
  severity: Severity,
  aql: number,
): SeverityPlan {
  if (aql === 0) {
    return { sampleSize: Math.min(lotQty, table[codeLetter][0]), ac: 0, re: 1 };
  }

  const column = AQL_VALUES.indexOf(aql);
  if (column === -1) {
    throw new BadRequestException(`AQL cho ${DEFECT_LABELS[severity].toLowerCase()} không hợp lệ.`);
  }

  let rowIndex = CODE_LETTERS.indexOf(codeLetter);
  let row = table[codeLetter];
  let cell = row[1][column];
  const direction = cell === '↑' ? -1 : 1;
  while (typeof cell === 'string') {
    rowIndex += direction;
    row = table[CODE_LETTERS[rowIndex]];
    cell = row[1][column];
  }

  const [ac, re] = cell;
  return { sampleSize: Math.min(lotQty, row[0]), ac, re };
}

export function planSampling({
  lotQty,
  level,
  aql,
  switchState = 'NORMAL',
}: SamplingRequest): SamplingPlan {
  if (!Number.isInteger(lotQty) || lotQty <= 0) {
    throw new BadRequestException('Cỡ lô phải là số nguyên lớn hơn 0.');
  }

  const levelIndex = INSPECTION_LEVELS.indexOf(level);
  if (levelIndex === -1) {
    throw new BadRequestException('Mức kiểm tra không hợp lệ.');
  }
  if (!SWITCH_STATES.includes(switchState)) {
    throw new BadRequestException('Chế độ kiểm tra không hợp lệ.');
  }

  const [, ...codeLetters] = LOT_SIZE_TABLE.find(([maxLotQty]) => lotQty <= maxLotQty);
  const codeLetter = codeLetters[levelIndex];
  const table = SINGLE_SAMPLING_TABLES[switchState];
  const plans = {
    critical: planForSeverity(table, codeLetter, lotQty, 'critical', aql?.critical),
    major: planForSeverity(table, codeLetter, lotQty, 'major', aql?.major),
    minor: planForSeverity(table, codeLetter, lotQty, 'minor', aql?.minor),
  };

  // Cỡ mẫu chung đủ cho cả ba mức, mỗi mức giữ cỡ mẫu của phương án tương ứng.
  const sampleSize = Math.max(plans.critical.sampleSize, plans.major.sampleSize, plans.minor.sampleSize);
  return {
    codeLetter,
    sampleSize,
    plans,
    ...(sampleSize === lotQty ? { fullInspection: true } : {}),
  };
}

export function suggestResult(
  plan: Pick<SamplingPlan, 'plans'>,
  defects: DefectCounts,
): { result: 'ACCEPT' | 'REJECT'; reasons: string[] } {
  // Đây là gợi ý. Người xác nhận chọn kết quả cuối cùng.
  let result: 'ACCEPT' | 'REJECT' = 'ACCEPT';
  const reasons = SEVERITIES.map((severity) => {
    const label = DEFECT_LABELS[severity];
    const count = defects?.[severity];
    if (!Number.isInteger(count) || count < 0) {
      throw new BadRequestException(`Số ${label.toLowerCase()} phải là số nguyên không âm.`);
    }

    const { re } = plan.plans[severity];
    const rejected = count >= re;
    if (rejected) {
      result = 'REJECT';
    }
    return `${label} ${count} / Re ${re} — ${rejected ? 'không đạt' : 'đạt'}`;
  });

  return { result, reasons };
}

@Injectable()
export class SamplingService {
  plan(request: SamplingRequest): SamplingPlan {
    return planSampling(request);
  }

  suggestResult(plan: SamplingPlan, defects: DefectCounts): ReturnType<typeof suggestResult> {
    return suggestResult(plan, defects);
  }
}
