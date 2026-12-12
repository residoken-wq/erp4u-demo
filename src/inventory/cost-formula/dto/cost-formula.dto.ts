import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { COST_FORMULA_SCOPES } from '../cost-formula.catalog';
import {
  CostFormulaAstNode,
  CostFormulaScope,
  RoundingMode,
  ZeroDivisionPolicy,
} from '../cost-formula.types';
import { findForbiddenOwnKey, isPlainAstObject } from '../cost-formula.validator';

export const COST_FORMULA_AST_MAX_BYTES = 16 * 1024;
export const COST_FORMULA_PREVIEW_VARS_MAX_BYTES = 8 * 1024;
export const COST_FORMULA_PREVIEW_VARS_MAX_KEYS = 50;
export const COST_FORMULA_BODY_MAX_BYTES = 32 * 1024;

@ValidatorConstraint({ name: 'AstJsonConstraint', async: false })
export class AstJsonConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!isPlainAstObject(value)) {
      return false;
    }
    if (findForbiddenOwnKey(value)) {
      return false;
    }
    try {
      const serialized = JSON.stringify(value);
      return Buffer.byteLength(serialized, 'utf8') <= COST_FORMULA_AST_MAX_BYTES;
    } catch {
      return false;
    }
  }

  defaultMessage(args: ValidationArguments): string {
    return `${args.property} phải là AST JSON hợp lệ và không vượt quá ${COST_FORMULA_AST_MAX_BYTES} bytes`;
  }
}

@ValidatorConstraint({ name: 'PreviewVariablesConstraint', async: false })
export class PreviewVariablesConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!isPlainAstObject(value)) {
      return false;
    }
    if (findForbiddenOwnKey(value)) {
      return false;
    }
    const keys = Object.keys(value);
    if (keys.length > COST_FORMULA_PREVIEW_VARS_MAX_KEYS) {
      return false;
    }
    for (const key of keys) {
      const num = value[key];
      if (typeof num !== 'number' || !Number.isFinite(num)) {
        return false;
      }
    }
    try {
      const serialized = JSON.stringify(value);
      return Buffer.byteLength(serialized, 'utf8') <= COST_FORMULA_PREVIEW_VARS_MAX_BYTES;
    } catch {
      return false;
    }
  }

  defaultMessage(args: ValidationArguments): string {
    return `${args.property} phải là object gồm các biến số hữu hạn (tối đa ${COST_FORMULA_PREVIEW_VARS_MAX_KEYS} biến, <= ${COST_FORMULA_PREVIEW_VARS_MAX_BYTES} bytes)`;
  }
}

export class ListCostFormulasQueryDto {
  @IsOptional()
  @IsIn(COST_FORMULA_SCOPES)
  target_scope?: CostFormulaScope;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  category_id?: number;

  @IsOptional()
  @IsIn(['true', 'false'])
  is_active?: string;
}

export class CreateCostFormulaDraftDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, {
    message: 'code chỉ được chứa chữ cái, số, dấu gạch dưới hoặc gạch ngang',
  })
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @IsIn(COST_FORMULA_SCOPES)
  target_scope: CostFormulaScope;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  category_id?: number | null;

  @IsObject()
  @Validate(AstJsonConstraint)
  ast_json: CostFormulaAstNode;

  @IsOptional()
  @IsIn(['ROUND_VND', 'NONE'])
  rounding_mode?: RoundingMode;

  @IsOptional()
  @IsIn(['FALLBACK_CURRENT', 'ERROR'])
  zero_div_policy?: ZeroDivisionPolicy;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class CreateDraftVersionDto {
  @IsObject()
  @Validate(AstJsonConstraint)
  ast_json: CostFormulaAstNode;

  @IsOptional()
  @IsIn(['ROUND_VND', 'NONE'])
  rounding_mode?: RoundingMode;

  @IsOptional()
  @IsIn(['FALLBACK_CURRENT', 'ERROR'])
  zero_div_policy?: ZeroDivisionPolicy;
}

export class UpdateCostFormulaDraftDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  category_id?: number | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version_id?: number;

  @IsOptional()
  @IsObject()
  @Validate(AstJsonConstraint)
  ast_json?: CostFormulaAstNode;

  @IsOptional()
  @IsIn(['ROUND_VND', 'NONE'])
  rounding_mode?: RoundingMode;

  @IsOptional()
  @IsIn(['FALLBACK_CURRENT', 'ERROR'])
  zero_div_policy?: ZeroDivisionPolicy;
}

export class ActivateCostFormulaDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version_id?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  effective_from?: string;
}

export class PreviewCostFormulaDto {
  @IsIn(COST_FORMULA_SCOPES)
  target_scope: CostFormulaScope;

  @IsObject()
  @Validate(AstJsonConstraint)
  ast_json: CostFormulaAstNode;

  @IsObject()
  @Validate(PreviewVariablesConstraint)
  variables: Record<string, number>;

  @IsOptional()
  @IsIn(['ROUND_VND', 'NONE'])
  rounding_mode?: RoundingMode;

  @IsOptional()
  @IsIn(['FALLBACK_CURRENT', 'ERROR'])
  zero_div_policy?: ZeroDivisionPolicy;
}
