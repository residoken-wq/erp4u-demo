import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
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

@Module({
  imports: [
    TypeOrmModule.forFeature([
      QualityInspection, QCDefectItem, QcTemplate, QcTemplateCriterion,
      QcTemplateAssignment, QualityInspectionLine, QualityInspectionCheck,
    ]),
  ],
  controllers: [QCController],
  providers: [QCService, SamplingService, QcTemplateResolver],
  exports: [QCService, SamplingService, QcTemplateResolver],
})
export class QCModule { }
