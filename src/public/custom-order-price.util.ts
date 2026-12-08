import { HttpException, HttpStatus } from '@nestjs/common';

export interface CustomOrderWizardOption {
  id: string;
  name: string;
  price_modifier?: number;
}

export interface CustomOrderWizardStep {
  id: string;
  label: string;
  options?: CustomOrderWizardOption[];
}

export interface CustomOrderWizardPriceTier {
  min_quantity: number;
  max_quantity?: number;
  base_price: number;
}

export interface CustomOrderWizardSubcategory {
  id: string;
  name: string;
  customization_steps?: CustomOrderWizardStep[];
  price_tiers?: CustomOrderWizardPriceTier[];
}

export interface CustomOrderWizardCategory {
  id: string;
  name: string;
  subcategories?: CustomOrderWizardSubcategory[];
}

export interface CustomOrderWizardConfig {
  categories?: CustomOrderWizardCategory[];
}

export const MAX_CUSTOM_ORDER_QUANTITY = 1_000_000;

export interface CustomOrderSelectionInput {
  step_id?: string;
  option_id?: string;
  step_label?: string;
  option_name?: string;
  modifier?: number;
}

export interface ResolvedCustomOrderSelection {
  stepId: string;
  stepLabel: string;
  optionId: string;
  optionName: string;
  priceModifier: number;
}

export interface CustomOrderPricingResult {
  unitPrice: number;
  basePrice: number;
  totalModifier: number;
  matchedCategory: CustomOrderWizardCategory;
  matchedSubcategory: CustomOrderWizardSubcategory;
  resolvedSelections: ResolvedCustomOrderSelection[];
}

function findCategory(
  categories: CustomOrderWizardCategory[],
  categoryKey: string,
): CustomOrderWizardCategory | undefined {
  const normalized = categoryKey.trim();
  return (
    categories.find((cat) => cat.id === normalized) ??
    categories.find((cat) => cat.name === normalized)
  );
}

function findSubcategory(
  subcategories: CustomOrderWizardSubcategory[],
  subcategoryKey: string,
): CustomOrderWizardSubcategory | undefined {
  const normalized = subcategoryKey.trim();
  return (
    subcategories.find((sub) => sub.id === normalized) ??
    subcategories.find((sub) => sub.name === normalized)
  );
}

function findStep(
  steps: CustomOrderWizardStep[],
  selection: CustomOrderSelectionInput,
): CustomOrderWizardStep | undefined {
  if (typeof selection.step_id === 'string' && selection.step_id.trim()) {
    const stepId = selection.step_id.trim();
    return steps.find((step) => step.id === stepId);
  }
  if (typeof selection.step_label === 'string' && selection.step_label.trim()) {
    const stepLabel = selection.step_label.trim();
    return (
      steps.find((step) => step.id === stepLabel) ??
      steps.find((step) => step.label === stepLabel)
    );
  }
  return undefined;
}

function findOption(
  options: CustomOrderWizardOption[],
  selection: CustomOrderSelectionInput,
): CustomOrderWizardOption | undefined {
  if (typeof selection.option_id === 'string' && selection.option_id.trim()) {
    const optionId = selection.option_id.trim();
    return options.find((opt) => opt.id === optionId);
  }
  if (typeof selection.option_name === 'string' && selection.option_name.trim()) {
    const optionName = selection.option_name.trim();
    return (
      options.find((opt) => opt.id === optionName) ??
      options.find((opt) => opt.name === optionName)
    );
  }
  return undefined;
}

export function validateCustomOrderQuantity(quantity: unknown): number {
  if (
    typeof quantity !== 'number' ||
    !Number.isFinite(quantity) ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_CUSTOM_ORDER_QUANTITY
  ) {
    throw new HttpException(
      `Số lượng phải là số nguyên dương từ 1 đến ${MAX_CUSTOM_ORDER_QUANTITY.toLocaleString('vi-VN')}`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return quantity;
}

/**
 * Resolve category, subcategory, selections, and tier-based unit price purely from DB WizardConfig.
 * Never reads client-supplied modifier or total_price.
 */
export function resolveCustomOrderPricing(
  config: unknown,
  category: string,
  subcategory: string,
  selections: CustomOrderSelectionInput[],
  quantity = 1,
): CustomOrderPricingResult {
  const validQuantity = validateCustomOrderQuantity(quantity);

  const parsedConfig =
    config && typeof config === 'object' ? (config as CustomOrderWizardConfig) : null;
  if (!parsedConfig || !Array.isArray(parsedConfig.categories) || parsedConfig.categories.length === 0) {
    throw new HttpException(
      'Chưa cấu hình danh mục sản phẩm tự thiết kế',
      HttpStatus.BAD_REQUEST,
    );
  }

  if (typeof category !== 'string' || !category.trim()) {
    throw new HttpException('Danh mục sản phẩm không hợp lệ', HttpStatus.BAD_REQUEST);
  }
  const matchedCategory = findCategory(parsedConfig.categories, category);
  if (!matchedCategory) {
    throw new HttpException('Danh mục sản phẩm không tồn tại', HttpStatus.BAD_REQUEST);
  }

  if (typeof subcategory !== 'string' || !subcategory.trim()) {
    throw new HttpException('Sản phẩm cấu hình không hợp lệ', HttpStatus.BAD_REQUEST);
  }
  const subcategories = Array.isArray(matchedCategory.subcategories)
    ? matchedCategory.subcategories
    : [];
  const matchedSubcategory = findSubcategory(subcategories, subcategory);
  if (!matchedSubcategory) {
    throw new HttpException('Sản phẩm cấu hình không tồn tại', HttpStatus.BAD_REQUEST);
  }

  if (!Array.isArray(selections)) {
    throw new HttpException('Danh sách lựa chọn cấu hình không hợp lệ', HttpStatus.BAD_REQUEST);
  }

  const steps = Array.isArray(matchedSubcategory.customization_steps)
    ? matchedSubcategory.customization_steps
    : [];
  const seenStepIds = new Set<string>();
  const resolvedSelections: ResolvedCustomOrderSelection[] = [];
  let totalModifier = 0;

  for (const sel of selections) {
    if (!sel || typeof sel !== 'object') {
      throw new HttpException('Lựa chọn cấu hình không hợp lệ', HttpStatus.BAD_REQUEST);
    }

    const matchedStep = findStep(steps, sel);
    if (!matchedStep) {
      throw new HttpException(
        'Bước tùy chỉnh không tồn tại trong cấu hình sản phẩm',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (seenStepIds.has(matchedStep.id)) {
      throw new HttpException(
        'Danh sách lựa chọn bị trùng bước tùy chỉnh',
        HttpStatus.BAD_REQUEST,
      );
    }
    seenStepIds.add(matchedStep.id);

    const options = Array.isArray(matchedStep.options) ? matchedStep.options : [];
    const matchedOption = findOption(options, sel);
    if (!matchedOption) {
      throw new HttpException(
        'Lựa chọn không tồn tại trong cấu hình sản phẩm',
        HttpStatus.BAD_REQUEST,
      );
    }

    const priceModifier = Number(matchedOption.price_modifier ?? 0);
    if (!Number.isFinite(priceModifier)) {
      throw new HttpException(
        'Cấu hình phụ phí tùy chọn không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );
    }

    totalModifier += priceModifier;
    resolvedSelections.push({
      stepId: matchedStep.id,
      stepLabel: matchedStep.label,
      optionId: matchedOption.id,
      optionName: matchedOption.name,
      priceModifier,
    });
  }

  let basePrice = 0;
  const priceTiers = Array.isArray(matchedSubcategory.price_tiers)
    ? matchedSubcategory.price_tiers
    : [];
  if (priceTiers.length > 0) {
    const sortedTiers = [...priceTiers].sort(
      (a, b) => Number(b.min_quantity) - Number(a.min_quantity),
    );
    const applicableTier =
      sortedTiers.find((t) => validQuantity >= Number(t.min_quantity)) ??
      sortedTiers[sortedTiers.length - 1];
    basePrice = Number(applicableTier.base_price);
    if (!Number.isFinite(basePrice) || basePrice < 0) {
      throw new HttpException(
        'Cấu hình bảng giá sản phẩm không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  const unitPrice = Math.round(basePrice + totalModifier);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) {
    throw new HttpException(
      'Đơn giá cấu hình không hợp lệ',
      HttpStatus.BAD_REQUEST,
    );
  }

  return {
    unitPrice,
    basePrice,
    totalModifier,
    matchedCategory,
    matchedSubcategory,
    resolvedSelections,
  };
}

/**
 * Pure helper returning server-computed unit price from WizardConfig data.
 */
export function computeCustomOrderUnitPrice(
  config: unknown,
  category: string,
  subcategory: string,
  selections: CustomOrderSelectionInput[],
  quantity = 1,
): number {
  return resolveCustomOrderPricing(config, category, subcategory, selections, quantity).unitPrice;
}
