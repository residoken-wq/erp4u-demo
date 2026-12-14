import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryModule } from '../inventory/inventory.module';
import { SamplingService } from './aql/sampling.service';
import { QualityInspection } from './quality-inspection.entity';
import { QCDefectItem } from './qc-defect-item.entity';
import { QCService } from './qc.service';
import { QCController } from './qc.controller';
import { QcTemplate } from './entities/qc-template.entity';
import { QcTemplateCriterion } from './entities/qc-template-criterion.entity';
import { QcTemplateAssignment } from './entities/qc-template-assignment.entity';
import { QualityInspectionLine } from './entities/quality-inspection-line.entity';
import { QualityInspectionCheck } from './entities/quality-inspection-check.entity';
import { QcTemplateResolver } from './qc-template-resolver.service';
import { QcTemplateAssignmentsController, QcTemplatesController } from './qc-templates.controller';
import { QcTemplatesService } from './qc-templates.service';
import { QcReceiptInspectionsService } from './qc-receipt-inspections.service';

@Module({
  imports: [
    InventoryModule,
    TypeOrmModule.forFeature([
      QualityInspection, QCDefectItem, QcTemplate, QcTemplateCriterion,
      QcTemplateAssignment, QualityInspectionLine, QualityInspectionCheck,
    ]),
  ],
  controllers: [QcTemplatesController, QcTemplateAssignmentsController, QCController],
  providers: [QCService, SamplingService, QcTemplateResolver, QcTemplatesService, QcReceiptInspectionsService],
  exports: [QCService, SamplingService, QcTemplateResolver],
})
export class QCModule { }
