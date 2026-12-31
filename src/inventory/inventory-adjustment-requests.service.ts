import { limitRows } from '../common/utils/limit-rows';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { InventoryService } from './inventory.service';
import {
  InventoryAdjustmentRequest,
  InventoryAdjustmentRequestStatus,
} from './entities/inventory-adjustment-request.entity';
import {
  InventoryVoucher,
  InventoryVoucherStatus,
  InventoryVoucherType,
} from './entities/inventory-voucher.entity';
import { InventoryVoucherItem } from './entities/inventory-voucher-item.entity';
import { InventoryStock } from './inventory-stock.entity';
import { assertNotComboProduct } from './inventory-lock.helper';
import { SystemService } from '../system/system.service';
import {
  acquireClientRequestLock,
  clientRequestFingerprint,
  normalizeClientRequestId,
} from '../common/utils/client-request-id.util';
import { INVENTORY_ADJUSTMENT_REQUEST_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { todayVN } from '../common/business-date';
import { FinanceService } from '../finance/finance.service';
import {
  STOCKTAKE_SHORTAGE_REFERENCE_TYPE,
  STOCKTAKE_SURPLUS_REFERENCE_TYPE,
} from '../finance/cash-account.utils';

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
 * - Bật: tạo phiếu chờ duyệt (bắt buộc lý do); người có quyền INVENTORY_ADJ_APPROVE:update
 *   (không phải người lập) duyệt mới ghi tồn, hoặc từ chối.
 * - Chốt phiếu kiểm kê khi bật cài đặt cũng tạo phiếu chờ duyệt (createPendingInTransaction).
 * - Duyệt/từ chối không đọc lại cài đặt: tắt cài đặt thì phiếu đang chờ vẫn xử lý được.
 */
@Injectable()
export class InventoryAdjustmentRequestsService {
  constructor(
    @InjectRepository(InventoryAdjustmentRequest)
    private readonly repo: Repository<InventoryAdjustmentRequest>,
    private readonly inventoryService: InventoryService,
    @Optional() private readonly systemService?: SystemService,
    @Optional() @Inject(forwardRef(() => FinanceService))
    private readonly financeService?: FinanceService,
  ) {}

  /**
   * Đọc cài đặt duyệt điều chỉnh tồn. Nếu không đọc được cài đặt thì báo lỗi
   * thay vì mặc định ghi tồn trực tiếp.
   */
  async isApprovalRequired(): Promise<boolean> {
    if (!this.systemService || typeof this.systemService.getValue !== 'function') return false;
    let raw: string | null | undefined;
    try {
      raw = await this.systemService.getValue(INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL_KEY);
    } catch {
      throw new ServiceUnavailableException(
        'Không đọc được cài đặt duyệt điều chỉnh tồn, vui lòng thử lại sau',
      );
    }
    const normalized = String(raw ?? '').trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }

  private generateCode(): string {
    const ymd = todayVN().replace(/-/g, '');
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
    const itemId = Number(input.itemId);
    const warehouseCode = String(input.warehouse || '').trim();
    const ref = input.ref ? String(input.ref).slice(0, 100) : null;
    const note = input.note ? String(input.note) : null;

    const clientRequestId = normalizeClientRequestId(immediateOptions?.clientRequestId);
    const fingerprint = clientRequestId
      ? clientRequestFingerprint({
          scope: 'ADJUST_REQUEST',
          type: input.type,
          itemType: input.itemType,
          itemId,
          quantity,
          warehouse: warehouseCode,
          reason,
          ref,
          note,
        })
      : null;

    try {
      return await this.repo.manager.transaction(async (manager) => {
        const repo = manager.getRepository(InventoryAdjustmentRequest);
        if (clientRequestId && fingerprint) {
          await acquireClientRequestLock(
            manager,
            INVENTORY_ADJUSTMENT_REQUEST_LOCK_NAMESPACE,
            clientRequestId,
            (manager as any)?.connection?.options?.type,
          );
          const existing = await this.findReplay(repo, clientRequestId, fingerprint);
          if (existing) return { pending_approval: true, replayed: true, request: existing };
        }

        await this.assertItemAdjustable(manager, input.itemType, itemId);
        const stockAtRequest = await this.readStockQuantity(manager, warehouseCode, input.itemType, itemId);

        const request = repo.create({
          code: this.generateCode(),
          adjust_type: input.type,
          item_type: input.itemType,
          item_id: itemId,
          warehouse_code: warehouseCode,
          quantity,
          reason,
          ref,
          note,
          status: 'PENDING',
          requested_by_user_id: actor.id ?? null,
          requested_by: actor.name,
          stock_at_request: stockAtRequest,
          client_request_id: clientRequestId,
          client_request_fingerprint: fingerprint,
        });
        const saved = await repo.save(request);
        return { pending_approval: true, request: saved };
      });
    } catch (err: any) {
      // Hai yêu cầu cùng client_request_id chạy song song: trả về phiếu đã lưu
      if (clientRequestId && fingerprint && this.isClientRequestIdUniqueViolation(err)) {
        const existing = await this.findReplay(this.repo, clientRequestId, fingerprint);
        if (existing) return { pending_approval: true, replayed: true, request: existing };
      }
      throw err;
    }
  }

  /**
   * Tạo phiếu chờ duyệt trong transaction của nghiệp vụ gọi (vd chốt kiểm kê).
   * Bên gọi chịu trách nhiệm khoá/kiểm tra mặt hàng và truyền tồn hiện tại.
   */
  async createPendingInTransaction(
    manager: EntityManager,
    input: {
      type: 'IMPORT' | 'EXPORT';
      itemType: 'PRODUCT' | 'MATERIAL';
      itemId: number;
      quantity: number;
      warehouse: string;
      reason: string;
      ref?: string | null;
      note?: string | null;
      stockAtRequest?: number | null;
      sourceStocktakeVoucherId?: number | null;
    },
    actor: AdjustActor,
  ): Promise<InventoryAdjustmentRequest> {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('Số lượng phải lớn hơn 0');
    }
    const reason = String(input.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Bắt buộc nhập lý do điều chỉnh');
    const repo = manager.getRepository(InventoryAdjustmentRequest);
    const request = repo.create({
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
      stock_at_request: input.stockAtRequest ?? null,
      client_request_id: null,
      client_request_fingerprint: null,
      source_stocktake_voucher_id: input.sourceStocktakeVoucherId ?? null,
    });
    return repo.save(request);
  }

  private async findReplay(
    repo: Repository<InventoryAdjustmentRequest>,
    clientRequestId: string,
    fingerprint: string,
  ): Promise<InventoryAdjustmentRequest | null> {
    const existing = await repo.findOne({ where: { client_request_id: clientRequestId } });
    if (!existing) return null;
    if (existing.client_request_fingerprint !== fingerprint) {
      throw new ConflictException('client_request_id đã được sử dụng cho yêu cầu điều chỉnh khác');
    }
    return existing;
  }

  private isClientRequestIdUniqueViolation(err: any): boolean {
    const code = err?.code ?? err?.driverError?.code;
    const text = `${err?.constraint ?? err?.driverError?.constraint ?? ''} ${err?.detail ?? err?.driverError?.detail ?? ''} ${err?.message ?? ''}`;
    return String(code) === '23505' && text.includes('client_request_id');
  }

  /** Mặt hàng phải tồn tại; sản phẩm COMBO không có tồn riêng nên không lập phiếu. */
  private async assertItemAdjustable(
    manager: EntityManager,
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
  ): Promise<void> {
    if (itemType === 'PRODUCT') {
      const product = await manager.getRepository<any>('Product').findOne({ where: { id: itemId } });
      if (!product) throw new BadRequestException('SP không tồn tại');
      assertNotComboProduct(product);
    } else {
      const material = await manager.getRepository<any>('Material').findOne({ where: { id: itemId } });
      if (!material) throw new BadRequestException('NPL không tồn tại');
    }
  }

  private async readStockQuantity(
    manager: EntityManager,
    warehouseCode: string,
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
  ): Promise<number> {
    const stock = await manager.getRepository(InventoryStock).findOne({
      where: { warehouse_code: warehouseCode, item_type: itemType, item_id: itemId },
    });
    return Number(stock?.quantity ?? 0);
  }

  private static stockDiffers(stockAtRequest: unknown, current: number): boolean {
    if (stockAtRequest === null || stockAtRequest === undefined) return false;
    return Math.abs(Number(stockAtRequest) - current) > 1e-9;
  }

  private composeNote(note?: string | null, reason?: string | null, ref?: string | null): string {
    const parts = [
      ref ? `Ref: ${String(ref).trim()}` : '',
      String(note ?? '').trim(),
      reason ? `Lý do: ${String(reason).trim()}` : '',
    ].filter(Boolean);
    return parts.join(' | ');
  }

  private requestWhere(status?: string) {
    if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
      return { status: status as InventoryAdjustmentRequestStatus };
    }
    return {};
  }

  async count(status?: string) {
    return { count: await this.repo.countBy(this.requestWhere(status)) };
  }

  async list(status?: string, onTruncated?: () => void) {
    const limit = 500;
    const where = this.requestWhere(status);
    const result = await this.repo.find({ where, order: { id: 'DESC' }, take: limit + 1 });
    const rows = limitRows(result, limit, onTruncated);
    const pending = rows.filter((r) => r.status === 'PENDING');
    if (pending.length === 0) return rows;
    const stockRepo = this.repo.manager.getRepository(InventoryStock);
    const keys = new Map<string, { warehouse_code: string; item_type: 'PRODUCT' | 'MATERIAL'; item_id: number }>();
    for (const r of pending) {
      keys.set(`${r.warehouse_code}::${r.item_type}::${r.item_id}`, {
        warehouse_code: r.warehouse_code,
        item_type: r.item_type,
        item_id: Number(r.item_id),
      });
    }
    const stocks = await stockRepo.find({ where: Array.from(keys.values()) });
    const qtyByKey = new Map<string, number>();
    for (const st of stocks || []) {
      qtyByKey.set(`${st.warehouse_code}::${st.item_type}::${st.item_id}`, Number(st.quantity ?? 0));
    }
    return rows.map((r) => {
      if (r.status !== 'PENDING') return r;
      const current = qtyByKey.get(`${r.warehouse_code}::${r.item_type}::${r.item_id}`) ?? 0;
      return {
        ...r,
        current_stock: current,
        stock_changed_since_request: InventoryAdjustmentRequestsService.stockDiffers(r.stock_at_request, current),
      };
    });
  }

  async approve(id: number, actor: AdjustActor, note?: string | null) {
    return this.repo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(InventoryAdjustmentRequest);
      const before = await repo.findOne({ where: { id: Number(id) } });
      if (!before) throw new NotFoundException(`Không tìm thấy phiếu điều chỉnh #${id}`);
      const approvedAt = new Date();
      const approvalDate = todayVN(approvedAt);
      const sourceId = Number(before.source_stocktake_voucher_id);
      let voucher: InventoryVoucher | null = null;
      if (this.financeService && Number.isInteger(sourceId) && sourceId > 0) {
        // Chỉ khóa kỳ, không từ chối dòng không phát sinh bút toán khi kỳ đã đóng.
        await this.financeService.lockTransactionPeriod(approvalDate, manager);
        voucher = await manager.getRepository(InventoryVoucher).findOne({
          where: {
            id: sourceId,
            voucher_type: InventoryVoucherType.COUNT,
            status: InventoryVoucherStatus.POSTED,
          },
          lock: { mode: 'pessimistic_write' },
        });
      }
      const request = await repo.findOne({ where: { id: Number(id) }, lock: { mode: 'pessimistic_write' } });
      if (!request) throw new NotFoundException(`Không tìm thấy phiếu điều chỉnh #${id}`);
      if (request.status !== 'PENDING') {
        throw new ConflictException(`Phiếu ${request.code} đã được xử lý (${request.status})`);
      }
      this.assertNotSelf(request, actor);
      if (request.source_stocktake_voucher_id !== before.source_stocktake_voucher_id) {
        throw new ConflictException(`Liên kết phiếu ${request.code} vừa thay đổi. Vui lòng thử lại.`);
      }

      const currentStock = await this.readStockQuantity(
        manager,
        request.warehouse_code,
        request.item_type,
        Number(request.item_id),
      );

      await this.inventoryService.adjustStock(
        request.adjust_type,
        request.item_type,
        request.item_id,
        Number(request.quantity),
        request.code,
        this.composeNote(request.note, request.reason, request.ref),
        request.warehouse_code,
        actor.name,
        manager,
        undefined,
        { rejectCombo: true },
      );

      if (voucher) await this.postStocktakeVariance(request, voucher, approvalDate, manager);

      request.status = 'APPROVED';
      request.decided_by_user_id = actor.id ?? null;
      request.decided_by = actor.name;
      request.decided_at = approvedAt;
      request.decision_note = note ? String(note).trim() || null : null;
      const saved = await repo.save(request);
      return {
        ...saved,
        current_stock_before_approval: currentStock,
        stock_changed_since_request: InventoryAdjustmentRequestsService.stockDiffers(
          request.stock_at_request,
          currentStock,
        ),
      };
    });
  }

  private async postStocktakeVariance(
    request: InventoryAdjustmentRequest,
    voucher: InventoryVoucher,
    approvalDate: string,
    manager: EntityManager,
  ) {
    if (!this.financeService) return;

    const line = await manager.getRepository(InventoryVoucherItem).findOne({
      where: {
        voucher_id: voucher.id,
        item_type: request.item_type,
        item_id: request.item_id,
        warehouse_code: request.warehouse_code,
      },
    });
    if (!line) return;

    const variance = Number(line.quantity);
    // Phiếu phải khớp đúng dòng lệch: chiều (thiếu → xuất, thừa → nhập) và số lượng.
    const expectedType = variance < 0 ? 'EXPORT' : 'IMPORT';
    if (request.adjust_type !== expectedType || Math.abs(Math.abs(variance) - Number(request.quantity)) > 1e-6) return;
    const unitCost = Number(line.unit_cost);
    const amount = Math.round(Math.abs(variance * unitCost) * 100) / 100;
    if (amount === 0) return;

    const isShortage = request.adjust_type === 'EXPORT';
    await this.financeService.createStocktakeTransaction({
      stocktake_voucher_id: voucher.id,
      reference_code: request.code,
      reference_type: isShortage ? STOCKTAKE_SHORTAGE_REFERENCE_TYPE : STOCKTAKE_SURPLUS_REFERENCE_TYPE,
      date: approvalDate,
      amount,
      description: `Giá trị hàng ${isShortage ? 'thiếu' : 'thừa'} khi kiểm kê ${voucher.code} (${voucher.effective_date})`,
      allocations: [{
        item_type: line.item_type,
        item_id: line.item_id,
        item_code: line.item_code || `#${line.item_id}`,
        warehouse_code: line.warehouse_code,
        variance,
        unit_cost: unitCost,
        value: amount,
      }],
    }, manager);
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
