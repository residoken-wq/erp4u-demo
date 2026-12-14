import { BadRequestException } from '@nestjs/common';
import { QcSamplingMethod } from '../entities/qc-template.entity';
import { MAX_QC_INTEGER, SamplingPlanPreviewQuery } from '../qc.dto';
import { planSampling, SamplingPlan } from './sampling.service';

export interface ReceiptSamplingPlan extends Omit<SamplingPlan, 'codeLetter'> {
  codeLetter: SamplingPlan['codeLetter'] | null;
}

export function receiptLotSize(lotQty: number): number {
  if (!Number.isFinite(lotQty) || lotQty <= 0 || lotQty > MAX_QC_INTEGER) {
    throw new BadRequestException('Số lượng thực nhập phải lớn hơn 0 và trong giới hạn số đơn vị kiểm tra');
  }
  return Math.ceil(lotQty);
}

export function planReceiptSampling(query: SamplingPlanPreviewQuery): ReceiptSamplingPlan {
  const lotSize = receiptLotSize(query.lot_qty);
  if (query.sampling_method === QcSamplingMethod.AQL) {
    return planSampling({
      lotQty: lotSize, level: query.inspection_level,
      aql: { critical: query.aql_critical, major: query.aql_major, minor: query.aql_minor },
    });
  }

  const fixedPercent = query.fixed_percent;
  if (query.sampling_method === QcSamplingMethod.FIXED_PERCENT &&
      (!Number.isFinite(fixedPercent) || fixedPercent < 0 || fixedPercent > 100)) {
    throw new BadRequestException('Tỷ lệ lấy mẫu cố định phải trong khoảng từ 0 đến 100');
  }
  const sampleSize = query.sampling_method === QcSamplingMethod.FULL_100
    ? lotSize
    : Math.ceil(lotSize * Math.round(fixedPercent * 100) / 10_000);
  const threshold = { sampleSize, ac: 0, re: 1 };
  return {
    codeLetter: null, sampleSize,
    plans: { critical: threshold, major: threshold, minor: threshold },
    ...(sampleSize === lotSize ? { fullInspection: true as const } : {}),
  };
}
