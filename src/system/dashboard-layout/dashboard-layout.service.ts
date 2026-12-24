import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DashboardLayout } from './dashboard-layout.entity';
import { getDefaultDashboardLayout, validateDashboardLayout, DashboardLayoutSchema } from './dashboard-layout.schema';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../../common/packages/entitlement-provider.interface';
import type { PackageKey } from '../../common/packages/package.registry';

// TODO(P13-T1): đổi sang PackageKey.STUDIO khi enum được thêm.
const STUDIO_PACKAGE = 'STUDIO' as PackageKey;

@Injectable()
export class DashboardLayoutService {
  private readonly logger = new Logger(DashboardLayoutService.name);

  constructor(
    @InjectRepository(DashboardLayout) private readonly repo: Repository<DashboardLayout>,
    @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements: EntitlementProvider,
  ) {}

  /** Bố cục đã lưu của một vai trò (cho trình chỉnh). Thiếu gói/bản ghi/hỏng → mặc định. */
  async getForRole(roleId: number): Promise<{ source: 'role' | 'default'; layout: DashboardLayoutSchema }> {
    return this.getMine({ group_id: roleId, role_name: null });
  }

  async getMine(user: { group_id?: number | null; role_name?: string | null } | null | undefined): Promise<{
    source: 'role' | 'default';
    layout: DashboardLayoutSchema;
  }> {
    const fallback = { source: 'default' as const, layout: getDefaultDashboardLayout(user?.role_name) };
    const roleId = user?.group_id;
    if (!roleId) return fallback;
    try {
      if (!(await this.entitlements.isEnabled(STUDIO_PACKAGE))) return fallback;
      const row = await this.repo.findOne({ where: { role_id: roleId } });
      if (!row) return fallback;
      if (validateDashboardLayout(row.layout).length > 0) {
        this.logger.warn(`Bố cục dashboard của vai trò ${roleId} không hợp lệ — dùng mặc định`);
        return fallback;
      }
      return { source: 'role', layout: row.layout };
    } catch (e) {
      this.logger.warn(`Không đọc được bố cục dashboard: ${(e as Error).message}`);
      return fallback;
    }
  }
}
