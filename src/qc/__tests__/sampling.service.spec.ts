import { BadRequestException } from '@nestjs/common';
import { planSampling, SamplingRequest, SamplingService, suggestResult } from '../aql/sampling.service';
import { InspectionLevel, SwitchState } from '../aql/sampling-tables';

const DEFAULT_REQUEST: SamplingRequest = {
  lotQty: 500,
  level: 'II',
  aql: { critical: 0, major: 2.5, minor: 4.0 },
};
const NO_DEFECTS = { critical: 0, major: 0, minor: 0 };

describe('SamplingService', () => {
  const service = new SamplingService();

  // MIL-STD-105E, Bảng I và II-A.
  it.each([
    [2, 'A', 2],
    [8, 'A', 2],
    [9, 'B', 3],
    [15, 'B', 3],
    [16, 'C', 5],
    [500, 'H', 50],
    [501, 'J', 80],
    [3200, 'K', 125],
    [3201, 'L', 200],
    [500000, 'P', 800],
    [500001, 'Q', 1250],
  ])('chọn mã cho lô %i ở mức II', (lotQty, codeLetter, baseSampleSize) => {
    const plan = service.plan({ ...DEFAULT_REQUEST, lotQty });
    expect(plan.codeLetter).toBe(codeLetter);
    expect(plan.plans.critical).toEqual({ sampleSize: baseSampleSize, ac: 0, re: 1 });
  });

  it.each<[number, InspectionLevel, string]>([
    [16, 'I', 'B'],
    [3201, 'I', 'J'],
    [16, 'III', 'D'],
    [500001, 'III', 'R'],
    [50, 'S-1', 'A'],
    [51, 'S-1', 'B'],
    [1201, 'S-2', 'D'],
    [501, 'S-3', 'E'],
    [500, 'S-4', 'E'],
    [501, 'S-4', 'F'],
  ])('chọn mã cho lô %i ở mức %s', (lotQty, level, codeLetter) => {
    expect(planSampling({ ...DEFAULT_REQUEST, lotQty, level }).codeLetter).toBe(codeLetter);
  });

  // Mã H, AQL 2.5 trong Bảng II-A, II-B và II-C.
  it.each<[SwitchState, number, number, number]>([
    ['NORMAL', 50, 3, 4],
    ['TIGHTENED', 50, 2, 3],
    ['REDUCED', 20, 1, 4],
  ])('tra cỡ mẫu và Ac/Re cho chế độ %s', (switchState, sampleSize, ac, re) => {
    const plan = service.plan({ ...DEFAULT_REQUEST, switchState });
    expect(plan.codeLetter).toBe('H');
    expect(plan.sampleSize).toBe(sampleSize);
    expect(plan.plans.critical).toEqual({ sampleSize, ac: 0, re: 1 });
    expect(plan.plans.major).toEqual({ sampleSize, ac, re });
    expect(plan.fullInspection).toBeUndefined();
  });

  it('đi theo mũi tên xuống từ mã A đến mã E ở AQL 1.0', () => {
    expect(planSampling({
      lotQty: 50,
      level: 'S-1',
      aql: { critical: 0, major: 1.0, minor: 6.5 },
    })).toEqual({
      codeLetter: 'A',
      sampleSize: 13,
      plans: {
        critical: { sampleSize: 2, ac: 0, re: 1 },
        major: { sampleSize: 13, ac: 0, re: 1 },
        minor: { sampleSize: 2, ac: 0, re: 1 },
      },
    });
  });

  it('đi theo mũi tên xuống từ mã A đến mã D ở AQL 2.5 của bảng Tightened', () => {
    const plan = planSampling({
      ...DEFAULT_REQUEST,
      lotQty: 50,
      level: 'S-1',
      switchState: 'TIGHTENED',
    });
    expect(plan.codeLetter).toBe('A');
    expect(plan.plans.major).toEqual({ sampleSize: 8, ac: 0, re: 1 });
  });

  it('đi theo mũi tên lên từ mã R đến mã L ở AQL 6.5 của bảng Reduced', () => {
    const plan = planSampling({
      ...DEFAULT_REQUEST,
      lotQty: 500001,
      level: 'III',
      switchState: 'REDUCED',
      aql: { ...DEFAULT_REQUEST.aql, minor: 6.5 },
    });
    expect(plan.codeLetter).toBe('R');
    expect(plan.sampleSize).toBe(800);
    expect(plan.plans.minor).toEqual({ sampleSize: 80, ac: 10, re: 13 });
  });

  it.each([1, 2, 8, 13])('kiểm 100%% khi cỡ mẫu bằng hoặc vượt lô %i', (lotQty) => {
    const plan = planSampling({
      lotQty,
      level: 'S-1',
      aql: { critical: 0, major: 1.0, minor: 6.5 },
    });
    expect(plan.sampleSize).toBe(lotQty);
    expect(plan.fullInspection).toBe(true);
    expect(plan.plans.major).toEqual({ sampleSize: lotQty, ac: 0, re: 1 });
    expect(plan.plans.critical.sampleSize).toBe(Math.min(2, lotQty));
  });

  it.each([0, -1, 1.5, Infinity, NaN])('từ chối cỡ lô %s', (lotQty) => {
    expect(() => planSampling({ ...DEFAULT_REQUEST, lotQty })).toThrow(
      new BadRequestException('Cỡ lô phải là số nguyên lớn hơn 0.'),
    );
  });

  it('từ chối mức kiểm tra và chế độ ngoài danh sách', () => {
    expect(() => planSampling({ ...DEFAULT_REQUEST, level: 'IV' as InspectionLevel }))
      .toThrow('Mức kiểm tra không hợp lệ.');
    expect(() => planSampling({ ...DEFAULT_REQUEST, switchState: 'UNKNOWN' as SwitchState }))
      .toThrow('Chế độ kiểm tra không hợp lệ.');
  });

  it.each([-1, 0.01, 3, 15, NaN])('từ chối AQL %s', (major) => {
    const request = { ...DEFAULT_REQUEST, aql: { ...DEFAULT_REQUEST.aql, major } };
    expect(() => planSampling(request)).toThrow('AQL cho lỗi nặng không hợp lệ.');
  });

  it('gợi ý chấp nhận tại Ac và ghi lý do tiếng Việt', () => {
    const plan = service.plan(DEFAULT_REQUEST);
    expect(service.suggestResult(plan, { critical: 0, major: 3, minor: 5 })).toEqual({
      result: 'ACCEPT',
      reasons: [
        'Lỗi nghiêm trọng 0 / Re 1 — đạt',
        'Lỗi nặng 3 / Re 4 — đạt',
        'Lỗi nhẹ 5 / Re 6 — đạt',
      ],
    });
  });

  it.each([
    ['critical', 1, 'Lỗi nghiêm trọng'],
    ['major', 4, 'Lỗi nặng'],
    ['minor', 6, 'Lỗi nhẹ'],
  ])('gợi ý loại khi số lỗi %s chạm Re', (severity, count, label) => {
    const plan = planSampling(DEFAULT_REQUEST);
    const suggestion = suggestResult(plan, { ...NO_DEFECTS, [severity]: count });
    expect(suggestion.result).toBe('REJECT');
    expect(suggestion.reasons).toContain(`${label} ${count} / Re ${count} — không đạt`);
  });

  it('dùng Re làm ngưỡng loại khi Ac và Re cách nhau nhiều đơn vị', () => {
    const plan = planSampling({ ...DEFAULT_REQUEST, switchState: 'REDUCED' });
    expect(suggestResult(plan, { ...NO_DEFECTS, major: 3 }).result).toBe('ACCEPT');
    expect(suggestResult(plan, { ...NO_DEFECTS, major: 4 }).result).toBe('REJECT');
  });

  it.each([-1, 1.5, Infinity])('từ chối số lỗi không hợp lệ %s', (minor) => {
    const plan = planSampling(DEFAULT_REQUEST);
    expect(() => suggestResult(plan, { ...NO_DEFECTS, minor }))
      .toThrow('Số lỗi nhẹ phải là số nguyên không âm.');
  });
});
