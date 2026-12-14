import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityManager, Like } from 'typeorm';
import { QC_CODE_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { acquireClientRequestLock } from '../common/utils/client-request-id.util';
import { QualityInspection } from './quality-inspection.entity';

export async function lockOpenInspection(manager: EntityManager, id: number) {
  const inspection = await manager.getRepository(QualityInspection).findOne({
    where: { id },
    lock: { mode: 'pessimistic_write' },
  });
  if (!inspection) throw new NotFoundException('Phiếu QC không tồn tại');
  if (inspection.confirmed_at != null) throw new BadRequestException('Phiếu QC đã xác nhận và không thể sửa');
  return inspection;
}

export async function getInspectionCode(manager: EntityManager, prefix: string, requestedCode?: string) {
  await acquireClientRequestLock(manager, QC_CODE_LOCK_NAMESPACE, 'quality_inspections', manager.connection.options.type);
  if (requestedCode) return requestedCode;

  const existing = await manager.getRepository(QualityInspection).find({
    select: { code: true },
    where: { code: Like(`${prefix}%`) },
  });
  let lastSequence = 0n;
  for (const { code } of existing) {
    const suffix = code.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const sequence = BigInt(suffix);
    if (sequence > lastSequence) lastSequence = sequence;
  }
  return `${prefix}${(lastSequence + 1n).toString().padStart(3, '0')}`;
}

export function assertInspectionQuantities(total: number, inspected: number, passed: number, defects: number) {
  if (
    [total, inspected, passed, defects].some(value => !Number.isInteger(value) || value < 0 || value > 2_147_483_647) ||
    passed + defects > inspected ||
    inspected > total
  ) {
    throw new BadRequestException(
      'Số lượng phải là số nguyên không âm và trong giới hạn lưu trữ. Tổng số đạt và số lỗi không được vượt số đã kiểm, số đã kiểm không được vượt tổng số lượng.',
    );
  }
}
