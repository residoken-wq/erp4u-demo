import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProductionOrder } from './entities/production-order.entity';
import { WorkOrder, WorkOrderStatus } from './work-order.entity';
import { WorkOrderStep } from './work-order-step.entity';
import { OutsourcingAssignment, AssignmentStatus } from './entities/outsourcing-assignment.entity';
import { Product } from '../products/product.entity';
import { ProductionFulfillmentOrder } from '../planning/pfo.entity';
import { InventoryService } from '../inventory/inventory.service';
import { ProductsService } from '../products/products.service';
import * as dayjs from 'dayjs';

export const VALID_PRODUCTION_ORDER_STATUSES = [
  'PLANNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;

export const VALID_WORK_ORDER_STEP_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
] as const;

@Injectable()
export class ProductionService {
  constructor(
    @InjectRepository(ProductionOrder) private prodRepo: Repository<ProductionOrder>,
    @InjectRepository(WorkOrder) private woRepo: Repository<WorkOrder>,
    @InjectRepository(WorkOrderStep) private stepRepo: Repository<WorkOrderStep>,
    @InjectRepository(OutsourcingAssignment) private assignRepo: Repository<OutsourcingAssignment>,
    private inventoryService: InventoryService,
    private productsService: ProductsService,
  ) {}

  private normalizeDateOnly(raw?: string | Date | null, fallback?: string): string {
    if (raw === undefined || raw === null || raw === '') {
      return fallback || dayjs().format('YYYY-MM-DD');
    }
    const parsed = dayjs(raw);
    if (!parsed.isValid()) {
      throw new BadRequestException(`Ngày không hợp lệ: ${raw}`);
    }
    return parsed.format('YYYY-MM-DD');
  }

  private generateOrderCode(): string {
    const stamp = dayjs().format('YYMMDD');
    const rand = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    return `LSX-${stamp}-${rand}`;
  }

  async createOrder(data: any) {
    if (!data || typeof data !== 'object') {
      throw new BadRequestException('Dữ liệu tạo lệnh sản xuất không hợp lệ');
    }

    const productId = Number(data.product_id);
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      throw new BadRequestException('Vui lòng chọn sản phẩm cần sản xuất (product_id hợp lệ)');
    }

    const quantity = Number(data.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('Số lượng sản xuất phải lớn hơn 0');
    }

    const startDate = this.normalizeDateOnly(data.start_date);
    const dueDate = this.normalizeDateOnly(data.due_date, startDate);
    if (dayjs(dueDate).isBefore(dayjs(startDate), 'day')) {
      throw new BadRequestException('Hạn hoàn thành (due_date) phải lớn hơn hoặc bằng ngày bắt đầu');
    }

    let pfoId: number | null = null;
    if (data.pfo_id !== undefined && data.pfo_id !== null && data.pfo_id !== '') {
      const parsedPfo = Number(data.pfo_id);
      if (!Number.isSafeInteger(parsedPfo) || parsedPfo <= 0) {
        throw new BadRequestException('pfo_id không hợp lệ');
      }
      pfoId = parsedPfo;
    }

    let assignedSupplierId: number | null = null;
    if (
      data.assigned_supplier_id !== undefined &&
      data.assigned_supplier_id !== null &&
      data.assigned_supplier_id !== ''
    ) {
      const parsedSupp = Number(data.assigned_supplier_id);
      if (!Number.isSafeInteger(parsedSupp) || parsedSupp <= 0) {
        throw new BadRequestException('assigned_supplier_id không hợp lệ');
      }
      assignedSupplierId = parsedSupp;
    }

    const rawCode = data.code !== undefined && data.code !== null ? String(data.code).trim() : '';
    const code = (rawCode || this.generateOrderCode()).toUpperCase();
    const soCodeRaw = data.so_code ?? data.sales_order_code ?? null;
    const initialSoCode = soCodeRaw ? String(soCodeRaw).trim() : null;

    return this.prodRepo.manager.transaction(async (manager) => {
      const prodRepo = manager.getRepository(ProductionOrder);
      const woRepo = manager.getRepository(WorkOrder);
      const productRepo = manager.getRepository(Product);
      const pfoRepo = manager.getRepository(ProductionFulfillmentOrder);

      const existingOrder = await prodRepo.findOne({ where: { code } });
      if (existingOrder) {
        throw new ConflictException(`Mã lệnh sản xuất "${code}" đã tồn tại`);
      }

      const product = await productRepo.findOne({ where: { id: productId } });
      if (!product) {
        throw new BadRequestException(`Sản phẩm #${productId} không tồn tại`);
      }

      let resolvedSoCode = initialSoCode;
      if (pfoId !== null) {
        const pfo = await pfoRepo.findOne({
          where: { id: pfoId },
          relations: ['sales_order'],
        });
        if (!pfo) {
          throw new NotFoundException(`Kế hoạch sản xuất (PFO #${pfoId}) không tồn tại`);
        }
        if ((pfo.status as string) === 'CANCELLED' || pfo.status === 'CLOSED') {
          throw new BadRequestException(
            `Không thể tạo lệnh sản xuất gắn PFO ${pfo.code} đang ở trạng thái ${pfo.status}`,
          );
        }
        if (!resolvedSoCode && pfo.sales_order?.order_code) {
          resolvedSoCode = pfo.sales_order.order_code;
        }
      }

      const order = prodRepo.create({
        code,
        product_id: productId,
        pfo_id: pfoId,
        sales_order_code: resolvedSoCode,
        assigned_supplier_id: assignedSupplierId,
        quantity: Math.round((quantity + Number.EPSILON) * 100) / 100,
        start_date: startDate,
        due_date: dueDate,
        status: 'PLANNED',
      });
      const saved = await prodRepo.save(order);

      // Atomic WorkOrder + Steps creation from Product Routing (rolls back ProductionOrder if routing save fails)
      const routings = await this.productsService.getRoutings(productId);
      if (Array.isArray(routings) && routings.length > 0) {
        const woCode = `WO-${saved.code}`;
        const existingWo = await woRepo.findOne({ where: { code: woCode } });
        if (existingWo) {
          throw new ConflictException(`Mã WorkOrder "${woCode}" đã tồn tại`);
        }

        const sortedRoutings = [...routings].sort(
          (a: any, b: any) => Number(a.order_index || 0) - Number(b.order_index || 0),
        );
        const wo = woRepo.create({
          code: woCode,
          product_sku: product.sku,
          quantity: Math.max(1, Math.round(quantity)),
          production_order_id: saved.id,
          pfo_id: pfoId,
          status: WorkOrderStatus.PENDING,
          steps: sortedRoutings.map((r: any, idx: number) => ({
            step_name: r.step_name || r.process?.name || `Công đoạn ${idx + 1}`,
            order_index: idx + 1,
            assigned_to: r.supplier?.name || null,
            supplier_id: r.supplier_id || null,
            status: 'PENDING',
          })),
        });
        await woRepo.save(wo);
      }

      const full = await prodRepo.findOne({
        where: { id: saved.id },
        relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
      });
      return full || saved;
    });
  }

  async getAllOrders() {
    return this.prodRepo.find({
      order: { created_at: 'DESC' },
      relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
    });
  }

  async getOrderById(id: number) {
    const order = await this.prodRepo.findOne({
      where: { id },
      relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
    });
    if (!order) {
      throw new NotFoundException('Lệnh sản xuất không tồn tại');
    }
    return order;
  }

  // --- MỚI: Lấy WorkOrders theo Plan ---
  async getWorkOrdersByPlan(pfoId: number) {
      return this.woRepo.find({
          where: { pfo_id: pfoId },
          relations: ['steps', 'production_order'],
          order: { created_at: 'DESC' }
      });
  }

  // --- MỚI: Lấy chi tiết WorkOrder ---
  async getWorkOrderDetail(id: number) {
      const wo = await this.woRepo.findOne({
          where: { id },
          relations: ['steps', 'production_order', 'production_order.product']
      });
      if (!wo) throw new NotFoundException('WorkOrder not found');
      return wo;
  }

  // --- MỚI: Cập nhật trạng thái step ---
  async updateStepStatus(stepId: number, status: string, data?: any) {
      if (!VALID_WORK_ORDER_STEP_STATUSES.includes(status as any)) {
          throw new BadRequestException(
              `Trạng thái công đoạn không hợp lệ (${VALID_WORK_ORDER_STEP_STATUSES.join(', ')})`,
          );
      }
      const step = await this.stepRepo.findOne({ where: { id: stepId }, relations: ['work_order'] });
      if (!step) throw new NotFoundException('Step not found');
      if (step.work_order?.status === WorkOrderStatus.CANCELLED) {
          throw new BadRequestException('Không thể cập nhật công đoạn của WorkOrder đã hủy');
      }

      step.status = status;
      if (status === 'IN_PROGRESS' && !step.actual_start) {
          step.actual_start = new Date();
      }
      if (status === 'COMPLETED') {
          step.actual_end = new Date();
      }
      if (data?.note) step.note = data.note;
      if (data?.supplier_id) step.supplier_id = data.supplier_id;

      await this.stepRepo.save(step);

      // Auto-update WorkOrder status
      const wo = await this.woRepo.findOne({ 
          where: { id: step.work_order.id }, 
          relations: ['steps'] 
      });
      if (wo) {
          const allCompleted = wo.steps.every(s => s.status === 'COMPLETED');
          const anyInProgress = wo.steps.some(s => s.status === 'IN_PROGRESS' || s.status === 'COMPLETED');
          
          if (allCompleted) {
              wo.status = WorkOrderStatus.COMPLETED;
          } else if (anyInProgress) {
              wo.status = WorkOrderStatus.IN_PROGRESS;
          }
          await this.woRepo.save(wo);
      }

      return step;
  }

  async deleteStep(stepId: number) {
      const step = await this.stepRepo.findOne({ where: { id: stepId } });
      if (!step) throw new NotFoundException('Step not found');
      await this.stepRepo.delete(stepId);
      return { success: true };
  }

  async startProduction(id: number) {
      const order = await this.prodRepo.findOne({ where: { id }, relations: ['product'] });
      if (!order) throw new NotFoundException('Order not found');
      if (order.status !== 'PLANNED') throw new BadRequestException('Invalid status');

      const boms = await this.productsService.getProductBOM(order.product.sku);
      
      for (const bom of boms) {
          const quantityToDeduct = Number(bom.quantity) * Number(order.quantity);
          await this.inventoryService.adjustStock(
              'EXPORT', 'MATERIAL', bom.material_id, quantityToDeduct, order.code, `Xuất sản xuất lệnh ${order.code}`,
              'KHO_NPL' 
          );
      }

      order.status = 'IN_PROGRESS';
      return this.prodRepo.save(order);
  }

  async finishProduction(id: number) {
      const order = await this.prodRepo.findOne({ where: { id } });
      if (!order) throw new NotFoundException('Order not found');
      
      await this.inventoryService.adjustStock(
          'IMPORT', 'PRODUCT', order.product_id, Number(order.quantity), order.code, `Nhập TP lệnh ${order.code}`,
          'KHO_TP'
      );

      order.status = 'COMPLETED';
      return this.prodRepo.save(order);
  }

  // =============================================
  // --- OUTSOURCING ASSIGNMENT (Multi-Supplier) ---
  // =============================================

  async createAssignment(data: any) {
    const assignment = this.assignRepo.create({
      code: data.code || `GC-${dayjs().format('YYMMDD')}-${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`,
      production_order_id: data.production_order_id || null,
      step_id: data.step_id || null,
      supplier_id: data.supplier_id,
      pfo_id: data.pfo_id || null,
      assigned_quantity: Number(data.assigned_quantity || 0),
      completed_quantity: 0,
      defect_quantity: 0,
      unit_price: Number(data.unit_price || 0),
      status: AssignmentStatus.PLANNED,
      deadline: data.deadline || null,
      note: data.note || null
    });
    return this.assignRepo.save(assignment);
  }

  async getAssignments(query?: { pfo_id?: number; supplier_id?: number; step_id?: number }) {
    const where: any = {};
    if (query?.pfo_id) where.pfo_id = query.pfo_id;
    if (query?.supplier_id) where.supplier_id = query.supplier_id;
    if (query?.step_id) where.step_id = query.step_id;

    return this.assignRepo.find({
      where,
      relations: ['supplier', 'production_order', 'step'],
      order: { created_at: 'DESC' }
    });
  }

  async getAssignmentDetail(id: number) {
    const a = await this.assignRepo.findOne({
      where: { id },
      relations: ['supplier', 'production_order', 'step']
    });
    if (!a) throw new NotFoundException('Phân bổ không tồn tại');
    return a;
  }

  async updateAssignment(id: number, data: any) {
    const a = await this.assignRepo.findOne({ where: { id } });
    if (!a) throw new NotFoundException('Phân bổ không tồn tại');

    if (data.status) a.status = data.status;
    if (data.completed_quantity !== undefined) a.completed_quantity = Number(data.completed_quantity);
    if (data.defect_quantity !== undefined) a.defect_quantity = Number(data.defect_quantity);
    if (data.actual_completion_date) a.actual_completion_date = data.actual_completion_date;
    if (data.note !== undefined) a.note = data.note;
    if (data.unit_price !== undefined) a.unit_price = Number(data.unit_price);

    return this.assignRepo.save(a);
  }

  async deleteAssignment(id: number) {
    const a = await this.assignRepo.findOne({ where: { id } });
    if (!a) throw new NotFoundException();
    if (a.status !== AssignmentStatus.PLANNED) {
      throw new BadRequestException('Chỉ xóa được phân bổ ở trạng thái PLANNED');
    }
    await this.assignRepo.delete(id);
    return { success: true };
  }
}
