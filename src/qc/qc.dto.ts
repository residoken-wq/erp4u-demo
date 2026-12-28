import { Transform, Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNumber,
  IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { AQL_VALUES, INSPECTION_LEVELS, InspectionLevel } from './aql/sampling-tables';
import { QcTemplateTargetType } from './entities/qc-template-assignment.entity';
import { QcCriterionCheckType } from './entities/qc-template-criterion.entity';
import { QcSamplingMethod, QcTemplateScope } from './entities/qc-template.entity';
import { QcCheckResult } from './entities/quality-inspection-check.entity';
import { DefectSeverity } from './qc-defect-item.entity';
import { QcFinalResult } from './quality-inspection.entity';

export const MAX_QC_INTEGER = 2_147_483_647;
const MAX_LOT_QUANTITY = 99_999_999_999.999;
const supplied = (_object: object, value: unknown) => value !== undefined;
const supportedAql = [0, ...AQL_VALUES];
const queryNumber = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() ? Number(value) : value;
const aqlRequired = (query: SamplingPlanPreviewQuery, value: unknown) =>
  query.sampling_method === QcSamplingMethod.AQL || value !== undefined;

export class SamplingPlanPreviewQuery {
  @Transform(queryNumber)
  @IsNumber()
  @Min(Number.MIN_VALUE)
  @Max(MAX_QC_INTEGER)
  lot_qty: number;

  @IsEnum(QcSamplingMethod)
  sampling_method: QcSamplingMethod;

  @IsIn(INSPECTION_LEVELS)
  inspection_level: InspectionLevel;

  @ValidateIf(aqlRequired)
  @Transform(queryNumber)
  @IsIn(supportedAql)
  aql_critical?: number;

  @ValidateIf(aqlRequired)
  @Transform(queryNumber)
  @IsIn(supportedAql)
  aql_major?: number;

  @ValidateIf(aqlRequired)
  @Transform(queryNumber)
  @IsIn(supportedAql)
  aql_minor?: number;

  @ValidateIf((query: SamplingPlanPreviewQuery, value) =>
    query.sampling_method === QcSamplingMethod.FIXED_PERCENT || value !== undefined)
  @Transform(queryNumber)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  fixed_percent?: number;
}

export class QcReceiptOptionsQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class QcCriterionDto {
  @ValidateIf(supplied)
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  id?: number;

  @IsString()
  @Matches(/\S/)
  name: string;

  @IsEnum(QcCriterionCheckType)
  check_type: QcCriterionCheckType;

  @IsOptional()
  @IsString()
  spec?: string | null;

  @IsOptional()
  @IsString()
  tolerance?: string | null;

  @IsEnum(DefectSeverity)
  default_severity: DefectSeverity;

  @ValidateIf(supplied)
  @IsBoolean()
  is_required?: boolean;

  @ValidateIf(supplied)
  @IsInt()
  @Min(0)
  @Max(MAX_QC_INTEGER)
  sort_order?: number;
}

export class SaveQcTemplateDto {
  @ValidateIf(supplied)
  @IsString()
  @Matches(/\S/)
  code?: string;

  @ValidateIf(supplied)
  @IsString()
  @Matches(/\S/)
  name?: string;

  @ValidateIf(supplied)
  @IsEnum(QcTemplateScope)
  scope?: QcTemplateScope;

  @ValidateIf(supplied)
  @IsEnum(QcSamplingMethod)
  sampling_method?: QcSamplingMethod;

  @ValidateIf(supplied)
  @IsIn(INSPECTION_LEVELS)
  inspection_level?: InspectionLevel;

  @ValidateIf(supplied)
  @IsIn(supportedAql)
  aql_critical?: number;

  @ValidateIf(supplied)
  @IsIn(supportedAql)
  aql_major?: number;

  @ValidateIf(supplied)
  @IsIn(supportedAql)
  aql_minor?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  fixed_percent?: number | null;

  @ValidateIf(supplied)
  @IsBoolean()
  is_default?: boolean;

  @ValidateIf(supplied)
  @IsBoolean()
  is_active?: boolean;

  @ValidateIf(supplied)
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QcCriterionDto)
  criteria?: QcCriterionDto[];
}

export class QcTemplateTargetQuery {
  @ValidateIf(supplied)
  @IsEnum(QcTemplateTargetType)
  target_type?: QcTemplateTargetType;

  @ValidateIf(supplied)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_QC_INTEGER)
  target_id?: number;

  @ValidateIf(supplied)
  @IsString()
  target_key?: string;

  @ValidateIf(supplied)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_QC_INTEGER)
  supplier_id?: number;
}

export class QcTemplateAssignmentQuery extends QcTemplateTargetQuery {
  @ValidateIf(supplied)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  template_id?: number;
}

export class CreateQcTemplateAssignmentDto extends QcTemplateTargetQuery {
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  template_id: number;

  @IsOptional()
  @IsIn(INSPECTION_LEVELS)
  inspection_level_override?: InspectionLevel | null;

  @IsOptional()
  @IsString()
  note?: string | null;
}

export class ResolveQcTemplateDto {
  @IsEnum(QcTemplateScope)
  scope: QcTemplateScope;

  @ValidateIf(supplied)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  material_id?: number;

  @ValidateIf(supplied)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  product_id?: number;

  @ValidateIf(supplied)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  supplier_id?: number;
}

export class CreateQcInspectionFromReceiptDto {
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  goods_receipt_id: number;

  @IsEnum(QcTemplateScope)
  scope: QcTemplateScope;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  client_request_id?: string;
}

export class QcInspectionCheckDto {
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  criterion_id: number;

  @IsEnum(QcCheckResult)
  result: QcCheckResult;

  @IsOptional()
  @IsString()
  measured_value?: string | null;

  @IsOptional()
  @IsString()
  note?: string | null;
}

export class SaveQcInspectionResultsDto {
  @IsInt()
  @Min(0)
  @Max(MAX_QC_INTEGER)
  defects_critical: number;

  @IsInt()
  @Min(0)
  @Max(MAX_QC_INTEGER)
  defects_major: number;

  @IsInt()
  @Min(0)
  @Max(MAX_QC_INTEGER)
  defects_minor: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QcInspectionCheckDto)
  checks: QcInspectionCheckDto[];
}

export class ConfirmQcInspectionLineDto {
  @IsInt()
  @Min(1)
  @Max(MAX_QC_INTEGER)
  line_id: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_LOT_QUANTITY)
  accepted_qty: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_LOT_QUANTITY)
  rejected_qty: number;
}

export class ConfirmQcInspectionDto {
  @IsEnum(QcFinalResult)
  result: QcFinalResult;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConfirmQcInspectionLineDto)
  lines: ConfirmQcInspectionLineDto[];

  @IsOptional()
  @IsString()
  override_reason?: string;
}
