import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InventoryService } from './inventory.service';
import {
  InventoryAdjustmentRequest,
  InventoryAdjustmentRequestStatus,
} from './entities/inventory-adjustment-request.entity';
import { SystemService } from '../system/system.service';
import { isSystemFlagEnabled } from '../common/utils/system-flag.util';

export const INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL_KEY = 'INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL';

export interface InventoryAdjustInput {
  type: 'IMPORT' | 'EXPORT';
  itemType: 'PRODUCT' | 'MATERIAL';
  itemId: number;
  quantity: number;
  warehouse: string;
  ref?: string | null;
  note?: string | null;
  reason?: string | null;
}

export interface AdjustActor {
  id?: number | null;
  name: string;
}

/**
 * Điều chỉnh tồn thủ công:
 * - Cài đặt INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL tắt (mặc định): ghi tồn ngay như cũ.
 * - Bật: tạo phiếu chờ duyệt (bắt buộc lý do); người có quyền INVENTORY:update
 *   (không phải người lập) duyệt mới ghi tồn, hoặc từ chối.
 */
@Injectable()
export class InventoryAdjustmentRequestsService {
  constructor(
    @InjectRepository(InventoryAdjustmentRequest)
    private readonly repo: Repository<InventoryAdjustmentRequest>,
    private readonly inventoryService: InventoryService,
    @Optional() private readonly systemService?: SystemService,
  ) {}

  async isApprovalRequired(): Promise<boolean> {
    return isSystemFlagEnabled(this.systemService, INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL_KEY, false);
  }

  private generateCode(): string {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `DCT-${ymd}-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  }

  /** Điểm vào của POST /inventory/adjust. */
  async adjust(
    input: InventoryAdjustInput,
    actor: AdjustActor,
    immediateOptions?: { clientRequestId?: string; rejectCombo: boolean },
  ) {
    const requireApproval = await this.isApprovalRequired();
    if (!requireApproval) {
      const adjustOptions: [manager?: undefined, clientRequestId?: string, options?: { rejectCombo: boolean }] =
        immediateOptions ? [undefined, immediateOptions.clientRequestId, { rejectCombo: immediateOptions.rejectCombo }] : [];
      const result = await this.inventoryService.adjustStock(
        input.type,
        input.itemType,
        input.itemId,
        input.quantity,
        input.ref as any,
        // Giữ nguyên hành vi cũ khi không nhập lý do
        (input.reason ? this.composeNote(input.note, input.reason) : input.note) as any,
        input.warehouse,
        actor.name,
        ...adjustOptions,
      );
      return result;
    }

    const reason = String(input.reason ?? '').trim();
    if (!reason) {
      throw new BadRequestException('Điều chỉnh tồn đang yêu cầu duyệt: bắt buộc nhập lý do điều chỉnh');
    }
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('Số lượng phải lớn hơn 0');
    }
    const request = this.repo.create({
      code: this.generateCode(),
      adjust_type: input.type,
      item_type: input.itemType,
      item_id: Number(input.itemId),
      warehouse_code: String(input.warehouse || '').trim(),
      quantity,
      reason,
      ref: input.ref ? String(input.ref).slice(0, 100) : null,
      note: input.note ? String(input.note) : null,
      status: 'PENDING',
      requested_by_user_id: actor.id ?? null,
      requested_by: actor.name,
    });
    const saved = await this.repo.save(request);
    return { pending_approval: true, request: saved };
  }

  private composeNote(note?: string | null, reason?: string | null): string {
    const parts = [String(note ?? '').trim(), reason ? `Lý do: ${String(reason).trim()}` : ''].filter(Boolean);
    return parts.join(' | ');
  }

  async list(status?: string) {
    const where: any = {};
    if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
      where.status = status as InventoryAdjustmentRequestStatus;
    }
    return this.repo.find({ where, order: { id: 'DESC' }, take: 500 });
  }

  async approve(id: number, actor: AdjustActor, note?: string | null) {
    return this.repo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(InventoryAdjustmentRequest);
      const request = await repo.findOne({ where: { id: Number(id) }, lock: { mode: 'pessimistic_write' } });
      if (!request) throw new NotFoundException(`Không tìm thấy phiếu điều chỉnh #${id}`);
      if (request.status !== 'PENDING') {
        throw new ConflictException(`Phiếu ${request.code} đã được xử lý (${request.status})`);
      }
      this.assertNotSelf(request, actor);

      await this.inventoryService.adjustStock(
        request.adjust_type,
        request.item_type,
        request.item_id,
        Number(request.quantity),
        request.code,
        this.composeNote(request.note, request.reason),
        request.warehouse_code,
        actor.name,
        manager,
      );

      request.status = 'APPROVED';
      request.decided_by_user_id = actor.id ?? null;
      request.decided_by = actor.name;
      request.decided_at = new Date();
      request.decision_note = note ? String(note).trim() || null : null;
      return repo.save(request);
    });
  }

  async reject(id: number, actor: AdjustActor, reason?: string | null) {
    const text = String(reason ?? '').trim();
    if (!text) throw new BadRequestException('Bắt buộc nhập lý do từ chối');
    return this.repo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(InventoryAdjustmentRequest);
      const request = await repo.findOne({ where: { id: Number(id) }, lock: { mode: 'pessimistic_write' } });
      if (!request) throw new NotFoundException(`Không tìm thấy phiếu điều chỉnh #${id}`);
      if (request.status !== 'PENDING') {
        throw new ConflictException(`Phiếu ${request.code} đã được xử lý (${request.status})`);
      }
      request.status = 'REJECTED';
      request.decided_by_user_id = actor.id ?? null;
      request.decided_by = actor.name;
      request.decided_at = new Date();
      request.decision_note = text;
      return repo.save(request);
    });
  }

  private assertNotSelf(request: InventoryAdjustmentRequest, actor: AdjustActor) {
    if (request.requested_by_user_id && actor.id && Number(request.requested_by_user_id) === Number(actor.id)) {
      throw new ForbiddenException('Người lập phiếu không được tự duyệt điều chỉnh tồn');
    }
  }
}
