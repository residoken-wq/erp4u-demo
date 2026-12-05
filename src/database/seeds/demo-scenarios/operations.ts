import { EntityManager } from 'typeorm';
import { Customer, CustomerType } from '../../../customers/customer.entity';
import type { CustomersService } from '../../../customers/customers.service';
import type { DiscussionsService } from '../../../discussions/discussions.service';
import { DiscussionComment } from '../../../discussions/entities/discussion-comment.entity';
import { Discussion } from '../../../discussions/entities/discussion.entity';
import type { InventorySamplesService } from '../../../inventory/samples/inventory-samples.service';
import { SampleTransaction, SampleTransactionStatus, SampleTransactionType } from '../../../inventory/samples/sample-transaction.entity';
import { Product } from '../../../products/product.entity';
import { Project, ProjectStatus } from '../../../projects/entities/project.entity';
import type { ProjectsService } from '../../../projects/projects.service';
import { Task, TaskStatus } from '../../../tasks/task.entity';
import type { TasksService } from '../../../tasks/tasks.service';
import { Scenario } from './index';
import { ensureScenarioActors } from './test-actors';

export interface OperationsScenarioContext {
  manager: EntityManager;
  customers: CustomersService;
  projects: ProjectsService;
  tasks: TasksService;
  discussions: DiscussionsService;
  samples: InventorySamplesService;
}

const marker = 'DEMO-S10';
const projectTitle = 'Dự án Test S10';

async function runSampleLoan({ manager, samples }: OperationsScenarioContext) {
  return manager.transaction(async tx => {
    const products = tx.getRepository(Product);
    const sku = `${marker}-MAU`;
    const product = await products.findOneBy({ sku }) ?? await products.save({
      sku, name: 'Sản phẩm hàng mẫu Test S10', product_type: 'STANDARD', unit: 'cái',
    });
    const transactions = tx.getRepository(SampleTransaction);
    const steps = [
      { code: `${marker}-MAU-NHAP`, type: SampleTransactionType.IMPORT, note: `${marker} Nhập mẫu Test` },
      { code: `${marker}-MAU-MUON`, type: SampleTransactionType.EXPORT, note: `${marker} Cho mượn mẫu Test` },
      { code: `${marker}-MAU-TRA`, type: SampleTransactionType.IMPORT, note: `${marker} Trả mẫu Test` },
    ];
    let changed = false;
    let loanId: number | undefined;
    for (const { code, type, note } of steps) {
      let record = await transactions.findOne({ where: { code }, relations: ['items'] });
      if (!record) {
        record = await samples.createTransaction({
          type, note, created_by: 'Nhân viên kho mẫu Test',
          reference_type: loanId ? 'SAMPLE_LOAN' : undefined, reference_id: loanId,
          receiver_name: 'Người nhận hàng mẫu Test', receiver_phone: '0900000010',
          items: [{ product_id: product.id, quantity: 1 }],
        }, { manager: tx, code });
      }
      if (!record || record.note !== note || record.type !== type ||
          record.items.length !== 1 || record.items[0].product_id !== product.id ||
          Number(record.items[0].quantity) !== 1 || (record.reference_id ?? undefined) !== loanId) {
        throw new Error(`Phiếu hàng mẫu ${code} có dữ liệu khác kịch bản.`);
      }
      if (record.status !== SampleTransactionStatus.COMPLETED) {
        await samples.confirmTransaction(record.id, tx);
        changed = true;
      }
      if (type === SampleTransactionType.EXPORT) loanId = record.id;
    }
    return changed;
  });
}

export const operationsScenario: Scenario<OperationsScenarioContext> = {
  code: 'S10',
  title: 'Dự án nội bộ Test, thảo luận, ghi chú BOD và mượn trả hàng mẫu',
  async run(ctx) {
    const { manager, customers, projects, tasks, discussions } = ctx;
    const [owner, participant] = await ensureScenarioActors(manager, marker, [
      'Người phụ trách dự án Test', 'Thành viên dự án Test',
    ]);
    const projectKey = { title: projectTitle, description: marker };
    let project = await manager.getRepository(Project).findOneBy(projectKey);
    let changed = false;
    if (!project) {
      project = await projects.create({ ...projectKey, status: ProjectStatus.ACTIVE }, owner);
      changed = true;
    }
    const taskRepo = manager.getRepository(Task);
    for (const [title, status] of [
      ['Khảo sát quy trình Test', TaskStatus.DONE],
      ['Triển khai nội bộ Test', TaskStatus.IN_PROGRESS],
      ['Kiểm tra bàn giao Test', TaskStatus.TODO],
    ] as const) {
      const key = { title, project_id: project.id, reference_code: marker };
      if (!await taskRepo.existsBy(key)) {
        await tasks.create({ ...key, status }, owner);
        changed = true;
      }
    }

    const title = `${marker} Thảo luận dự án Test`;
    const group_id = owner.group_id;
    let thread = await manager.getRepository(Discussion).findOneBy({ title, group_id });
    if (!thread) {
      thread = await discussions.create({ title, group_id, content: 'Trao đổi tiến độ dự án nội bộ Test.' }, owner);
      changed = true;
    }
    const comments = manager.getRepository(DiscussionComment);
    for (const [actor, content] of [
      [participant, 'Phản hồi Test 01. Đã khảo sát quy trình.'],
      [owner, 'Phản hồi Test 02. Chuẩn bị bước kiểm tra bàn giao.'],
    ] as const) {
      if (!await comments.existsBy({ discussion_id: thread.id, user_id: actor.id, content })) {
        await discussions.addComment(thread.id, { content }, actor);
        changed = true;
      }
    }

    const code = `${marker}-LEAD`;
    const lead = await manager.getRepository(Customer).findOneBy({ code }) ?? await customers.create({
      code, name: 'Khách hàng Test S10', type: CustomerType.LEAD, lead_status: 'NEW', lead_source: 'OTHER',
      email: 'customer-test-s10@example.com', phone: '0900000110',
    });
    const followUp = lead.bod_follow_up ?? {};
    const notes = {
      photo_note: `${marker} Media Test. Chuẩn bị ảnh hàng mẫu.`,
      other_note: `${marker} Ghi chú Test. Hẹn kiểm tra bàn giao nội bộ.`,
    };
    const missingNotes = Object.fromEntries(Object.entries(notes).filter(([field]) => !followUp[field]));
    if (Object.keys(missingNotes).length) {
      await customers.updateBodFollowUp(lead.id, { ...followUp, ...missingNotes });
      changed = true;
    }

    const samplesChanged = await runSampleLoan(ctx);
    return changed || samplesChanged ? 'created' : 'skipped';
  },
};
