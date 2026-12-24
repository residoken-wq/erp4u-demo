import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { PackageKey } from '../common/packages/package.registry';
import { PrintDocType } from '../common/print-template/schema';
import { fallbackId, PrintOption, SYSTEM_TEMPLATES } from '../common/print-template/system-templates';
import { validatePrintTemplateSchema } from '../common/print-template/validate';
import { SystemConfig } from '../system/system-config.entity';
import { PrintTemplate } from './print-template.entity';

function configKey(type: PrintDocType) {
  if (!['QUOTATION', 'SALES_INVOICE', 'POS_RECEIPT'].includes(type)) {
    throw new BadRequestException('Loại chứng từ không hợp lệ');
  }
  return 'PRINT_DEFAULT_TEMPLATE_' + type;
}

@Injectable()
export class PrintTemplatesService {
  constructor(
    @InjectRepository(PrintTemplate) private readonly templates: Repository<PrintTemplate>,
    @InjectRepository(SystemConfig) private readonly configs: Repository<SystemConfig>,
    @Inject(ENTITLEMENT_PROVIDER) private readonly packages: EntitlementProvider,
  ) {}

  async list(type: PrintDocType): Promise<PrintOption[]> {
    configKey(type);
    if (!await this.packages.isEnabled(PackageKey.STUDIO)) return SYSTEM_TEMPLATES;
    const rows = await this.templates.find({ where: { doc_type: type }, order: { name: 'ASC' } });
    return SYSTEM_TEMPLATES.concat(rows
      .filter(row => validatePrintTemplateSchema(row.schema, type).ok)
      .map(({ uuid, name, schema }) => ({ id: uuid, name, schema, paper: schema.paper })));
  }

  async getDefault(type: PrintDocType) {
    const config = await this.configs.findOneBy({ key: configKey(type) });
    const fallback = SYSTEM_TEMPLATES.find(t => t.id === fallbackId(type));
    if (!config?.value) return fallback;
    const system = SYSTEM_TEMPLATES.find(t => t.id === config.value);
    return system ?? (await this.list(type)).find(t => t.id === config.value) ?? fallback;
  }

  async setDefault(type: PrintDocType, id: string) {
    const key = configKey(type);
    const selected = (await this.list(type)).find(t => t.id === id);
    if (!selected) throw new BadRequestException('Mẫu in không khả dụng');
    await this.configs.upsert({ key, value: selected.id }, ['key']);
    return selected;
  }
}
