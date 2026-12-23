import { ACTION_COLUMN, PERMISSION_MODULES } from '../auth/permission-catalog';
import { PackageKey } from '../common/packages/package.registry';
import {
  HELP_ARTICLE_STATUSES,
  HELP_ARTICLE_TYPES,
  HELP_ROLE_CATEGORIES,
  HELP_VIDEO_LEVELS,
} from './help-content.types';
import type {
  HelpArticleRecord,
  KnowledgeVideoRecord,
} from './help-content.types';

export interface HelpValidationContext {
  knownIds: Set<string>;
}

const STANDARD_ARTICLE_ID_RE = /^[A-Z]{2,5}-\d{3}[A-Z]?$/;
const SLUG_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const LEGACY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const VALID_CATEGORIES = new Set<string>(HELP_ROLE_CATEGORIES);
const VALID_PACKAGES = new Set<string>(Object.values(PackageKey));
const VALID_PERMISSION_MODULES = new Set<string>(PERMISSION_MODULES.map((m) => m.code));
const VALID_PERMISSION_ACTIONS = new Set<string>(Object.keys(ACTION_COLUMN));
const VALID_ARTICLE_TYPES = new Set<string>(HELP_ARTICLE_TYPES);
const VALID_ARTICLE_STATUSES = new Set<string>(HELP_ARTICLE_STATUSES);
const VALID_VIDEO_LEVELS = new Set<string>(HELP_VIDEO_LEVELS);

const DISALLOWED_HTML_TAG_RE =
  /<\/?(?:script|iframe|object|embed|style|link|meta|base|form|input|button|textarea|select|img|svg|video|audio|source|div|span|p|br|hr|a|h[1-6]|ul|ol|li|table|tr|td|th|thead|tbody|body|html|head)\b[^>]*>/i;
const DISALLOWED_EVENT_HANDLER_RE = /<[a-zA-Z][^>]*\son[a-z]+\s*=/i;
const DISALLOWED_JS_URI_RE = /\bjavascript\s*:/i;

function hasUnsafeHtmlOrScript(value: string): boolean {
  return (
    DISALLOWED_HTML_TAG_RE.test(value) ||
    DISALLOWED_EVENT_HANDLER_RE.test(value) ||
    DISALLOWED_JS_URI_RE.test(value)
  );
}

function checkTextField(
  errors: string[],
  value: unknown,
  fieldLabel: string,
  required = true,
): value is string {
  if (value === undefined || value === null) {
    if (required) {
      errors.push(`Trường "${fieldLabel}" là bắt buộc.`);
    }
    return false;
  }
  if (typeof value !== 'string') {
    errors.push(`Trường "${fieldLabel}" phải là chuỗi văn bản.`);
    return false;
  }
  if (required && !value.trim()) {
    errors.push(`Trường "${fieldLabel}" không được để trống.`);
    return false;
  }
  if (hasUnsafeHtmlOrScript(value)) {
    errors.push(`Trường "${fieldLabel}" không được chứa mã HTML hoặc script.`);
  }
  return true;
}

function checkTextArray(
  errors: string[],
  value: unknown,
  fieldLabel: string,
  options: { required?: boolean; allowEmptyItems?: boolean } = {},
): void {
  if (value === undefined) {
    if (options.required) {
      errors.push(`Trường "${fieldLabel}" là bắt buộc.`);
    }
    return;
  }
  if (!Array.isArray(value)) {
    errors.push(`Trường "${fieldLabel}" phải là mảng chuỗi.`);
    return;
  }
  value.forEach((item, index) => {
    checkTextField(errors, item, `${fieldLabel}[${index}]`, !options.allowEmptyItems);
  });
}

function validateStepTable(errors: string[], table: unknown, path: string): void {
  if (!table || typeof table !== 'object' || Array.isArray(table)) {
    errors.push(`Bảng ${path} không hợp lệ.`);
    return;
  }
  const { caption, columns, rows } = table as Record<string, unknown>;
  function checkCell(value: unknown, field: string): void {
    if (typeof value !== 'string') {
      errors.push(`Trường "${field}" phải là chuỗi văn bản.`);
    } else if (hasUnsafeHtmlOrScript(value) || /<script/i.test(value)) {
      errors.push(`Trường "${field}" không được chứa mã HTML hoặc script.`);
    }
  }

  if (caption !== undefined) checkCell(caption, path + '.caption');
  if (!Array.isArray(columns) || columns.length < 1 || columns.length > 8) {
    errors.push(`${path}.columns phải có từ 1 đến 8 cột.`);
    return;
  }
  columns.forEach((column, i) => checkCell(column, `${path}.columns[${i}]`));
  if (!Array.isArray(rows) || rows.length > 100) {
    errors.push(`${path}.rows phải là mảng tối đa 100 dòng.`);
    return;
  }
  rows.forEach((row, i) => {
    const rowPath = `${path}.rows[${i}]`;
    if (!Array.isArray(row) || row.length !== columns.length) {
      errors.push(`${rowPath} phải có đúng ${columns.length} ô.`);
      return;
    }
    row.forEach((cell, j) => checkCell(cell, `${rowPath}[${j}]`));
  });
}

function isValidRecordId(id: string): boolean {
  if (!id || id.length > 64) return false;
  return STANDARD_ARTICLE_ID_RE.test(id) || SLUG_ID_RE.test(id);
}

function validateDeepLink(
  errors: string[],
  deepLink: unknown,
  prefix: string,
  allowFallbackPath: boolean,
): void {
  if (deepLink === undefined) return;
  if (!deepLink || typeof deepLink !== 'object') {
    errors.push(`Trường "${prefix}" phải là đối tượng hợp lệ.`);
    return;
  }
  const link = deepLink as Record<string, unknown>;
  checkTextField(errors, link.label, `${prefix}.label`, true);
  if (checkTextField(errors, link.path, `${prefix}.path`, true)) {
    if (!String(link.path).startsWith('/')) {
      errors.push(`Trường "${prefix}.path" phải bắt đầu bằng "/".`);
    }
  }
  if (allowFallbackPath && link.fallbackPath !== undefined) {
    if (checkTextField(errors, link.fallbackPath, `${prefix}.fallbackPath`, true)) {
      if (!String(link.fallbackPath).startsWith('/')) {
        errors.push(`Trường "${prefix}.fallbackPath" phải bắt đầu bằng "/".`);
      }
    }
  }
}

export function validateHelpArticle(
  a: HelpArticleRecord,
  ctx: HelpValidationContext,
): string[] {
  const errors: string[] = [];
  if (!a || typeof a !== 'object') {
    return ['Dữ liệu bài hướng dẫn không hợp lệ.'];
  }

  if (typeof a.id !== 'string' || !a.id.trim()) {
    errors.push('Mã bài viết (id) không được để trống.');
  } else if (!isValidRecordId(a.id)) {
    errors.push(
      `Mã bài viết (id) "${a.id}" không đúng định dạng (ví dụ: SAL-001 hoặc slug chữ thường nối bằng dấu gạch ngang).`,
    );
  }

  if (a.legacyId !== undefined) {
    if (typeof a.legacyId !== 'string' || !LEGACY_ID_RE.test(a.legacyId)) {
      errors.push(`Mã cũ (legacyId) "${String(a.legacyId)}" không hợp lệ.`);
    }
  }

  checkTextField(errors, a.title, 'title', true);
  checkTextField(errors, a.categoryName, 'categoryName', true);
  checkTextField(errors, a.summary, 'summary', true);
  checkTextField(errors, a.estimatedReadTime, 'estimatedReadTime', true);
  checkTextField(errors, a.updatedAt, 'updatedAt', true);

  if (typeof a.category !== 'string' || !VALID_CATEGORIES.has(a.category)) {
    errors.push(`Phân hệ (category) "${String(a.category)}" không hợp lệ.`);
  }

  checkTextArray(errors, a.tags, 'tags', { required: true, allowEmptyItems: false });

  if (a.youtubeId !== undefined && a.youtubeId !== '') {
    if (typeof a.youtubeId !== 'string' || !YOUTUBE_ID_RE.test(a.youtubeId)) {
      errors.push(`youtubeId "${String(a.youtubeId)}" phải gồm đúng 11 ký tự hợp lệ.`);
    }
  }

  if (a.videoUrl !== undefined && a.videoUrl !== '') {
    checkTextField(errors, a.videoUrl, 'videoUrl', true);
  }

  if (a.status !== undefined && !VALID_ARTICLE_STATUSES.has(a.status)) {
    errors.push(`Trạng thái (status) "${String(a.status)}" không hợp lệ.`);
  }

  if (a.type !== undefined && !VALID_ARTICLE_TYPES.has(a.type)) {
    errors.push(`Loại bài viết (type) "${String(a.type)}" không hợp lệ.`);
  }

  if (a.packages !== undefined) {
    if (!Array.isArray(a.packages)) {
      errors.push('Danh sách gói (packages) phải là mảng.');
    } else {
      a.packages.forEach((pkg, index) => {
        if (typeof pkg !== 'string' || !VALID_PACKAGES.has(pkg)) {
          errors.push(`Gói dịch vụ không hợp lệ tại packages[${index}]: "${String(pkg)}".`);
        }
      });
    }
  }

  if (a.permissions !== undefined) {
    if (!Array.isArray(a.permissions)) {
      errors.push('Danh sách quyền (permissions) phải là mảng.');
    } else {
      a.permissions.forEach((perm, index) => {
        if (!perm || typeof perm !== 'object') {
          errors.push(`Quyền tại permissions[${index}] không hợp lệ.`);
          return;
        }
        if (typeof perm.module !== 'string' || !VALID_PERMISSION_MODULES.has(perm.module)) {
          errors.push(
            `Module quyền không tồn tại tại permissions[${index}].module: "${String(perm.module)}".`,
          );
        }
        if (perm.orModule !== undefined) {
          if (typeof perm.orModule !== 'string' || !VALID_PERMISSION_MODULES.has(perm.orModule)) {
            errors.push(
              `Module quyền thay thế không tồn tại tại permissions[${index}].orModule: "${String(perm.orModule)}".`,
            );
          } else if (perm.orModule === perm.module) {
            errors.push(
              `permissions[${index}].orModule "${perm.orModule}" không được trùng với module chính.`,
            );
          }
        }
        if (typeof perm.action !== 'string' || !VALID_PERMISSION_ACTIONS.has(perm.action)) {
          errors.push(
            `Hành động quyền không hợp lệ tại permissions[${index}].action: "${String(perm.action)}".`,
          );
        }
      });
    }
  }

  if (a.steps !== undefined) {
    if (!Array.isArray(a.steps)) {
      errors.push('Danh sách bước (steps) phải là mảng.');
    } else {
      a.steps.forEach((step, index) => {
        if (!step || typeof step !== 'object') {
          errors.push(`Bước steps[${index}] không hợp lệ.`);
          return;
        }
        checkTextField(errors, step.title, `steps[${index}].title`, true);
        checkTextField(errors, step.description, `steps[${index}].description`, true);
        if (step.table !== undefined) {
          validateStepTable(errors, step.table, `steps[${index}].table`);
        }
        if (step.tip !== undefined) {
          checkTextField(errors, step.tip, `steps[${index}].tip`, false);
        }
        if (step.warning !== undefined) {
          checkTextField(errors, step.warning, `steps[${index}].warning`, false);
        }
        if (step.image !== undefined) {
          checkTextField(errors, step.image, `steps[${index}].image`, false);
        }
        if (step.icon !== undefined) {
          checkTextField(errors, step.icon, `steps[${index}].icon`, false);
        }
      });
    }
  }

  validateDeepLink(errors, a.deepLink, 'deepLink', true);

  const knownIds = ctx?.knownIds;
  for (const field of ['related', 'relatedTopics'] as const) {
    const refs = a[field];
    if (refs === undefined) continue;
    if (!Array.isArray(refs)) {
      errors.push(`Trường "${field}" phải là mảng mã bài viết.`);
      continue;
    }
    refs.forEach((targetId, index) => {
      if (typeof targetId !== 'string' || !targetId.trim()) {
        errors.push(`Liên kết tại ${field}[${index}] không hợp lệ.`);
      } else if (knownIds && !knownIds.has(targetId)) {
        errors.push(`Liên kết tại ${field}[${index}] trỏ tới mã bài viết không tồn tại: "${targetId}".`);
      }
    });
  }

  checkTextArray(errors, a.audience, 'audience', { required: false, allowEmptyItems: false });
  checkTextArray(errors, a.evidence, 'evidence', { required: false, allowEmptyItems: false });

  return errors;
}

export function validateKnowledgeVideo(
  v: KnowledgeVideoRecord,
  ctx: HelpValidationContext,
): string[] {
  const errors: string[] = [];
  if (!v || typeof v !== 'object') {
    return ['Dữ liệu video hướng dẫn không hợp lệ.'];
  }

  if (typeof v.id !== 'string' || !v.id.trim()) {
    errors.push('Mã video (id) không được để trống.');
  } else if (!isValidRecordId(v.id)) {
    errors.push(
      `Mã video (id) "${v.id}" không đúng định dạng (ví dụ: video-easyinvoice hoặc VID-001).`,
    );
  }

  checkTextField(errors, v.title, 'title', true);
  checkTextField(errors, v.categoryName, 'categoryName', true);
  checkTextField(errors, v.description, 'description', true);
  checkTextField(errors, v.duration, 'duration', true);

  if (typeof v.category !== 'string' || !VALID_CATEGORIES.has(v.category)) {
    errors.push(`Phân hệ (category) "${String(v.category)}" không hợp lệ.`);
  }

  if (typeof v.level !== 'string' || !VALID_VIDEO_LEVELS.has(v.level)) {
    errors.push(`Mức độ (level) "${String(v.level)}" không hợp lệ.`);
  }

  if (v.badge !== undefined) {
    checkTextField(errors, v.badge, 'badge', false);
  }
  if (v.thumbnailUrl !== undefined) {
    checkTextField(errors, v.thumbnailUrl, 'thumbnailUrl', false);
  }

  if (v.youtubeId !== undefined && v.youtubeId !== '') {
    if (typeof v.youtubeId !== 'string' || !YOUTUBE_ID_RE.test(v.youtubeId)) {
      errors.push(`youtubeId "${String(v.youtubeId)}" phải gồm đúng 11 ký tự hợp lệ.`);
    }
  }

  if (v.videoUrl !== undefined && v.videoUrl !== '') {
    checkTextField(errors, v.videoUrl, 'videoUrl', true);
  }

  checkTextArray(errors, v.keySteps, 'keySteps', { required: true, allowEmptyItems: false });
  validateDeepLink(errors, v.deepLink, 'deepLink', false);

  if (v.topicId !== undefined && v.topicId !== '') {
    if (typeof v.topicId !== 'string' || !v.topicId.trim()) {
      errors.push('topicId không hợp lệ.');
    } else if (ctx?.knownIds && !ctx.knownIds.has(v.topicId)) {
      errors.push(`topicId trỏ tới mã bài viết không tồn tại: "${v.topicId}".`);
    }
  }

  return errors;
}
