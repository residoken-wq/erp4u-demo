import * as fs from 'fs';
import * as path from 'path';
import { HELP_CONTENT_SCHEMA_VERSION } from './help-content.types';
import type { HelpContentDocument } from './help-content.types';

/**
 * Stable path to the bundled help-content.json file inside the backend build/image.
 * Works from both src/help/ (dev/jest) and dist/help/ (production/cloud submodule).
 */
export const HELP_BUNDLE_PATH = path.resolve(
  __dirname,
  'assets',
  'help-content.json',
);

export function loadHelpBundle(
  bundlePath: string = HELP_BUNDLE_PATH,
): HelpContentDocument {
  if (!fs.existsSync(bundlePath)) {
    throw new Error(
      `Không tìm thấy file bundle nội dung trợ giúp tại: ${bundlePath}`,
    );
  }

  let parsed: unknown;
  try {
    const raw = fs.readFileSync(bundlePath, 'utf8');
    parsed = JSON.parse(raw);
  } catch (err: any) {
    throw new Error(
      `Không thể đọc/phân tích JSON bundle tại ${bundlePath}: ${err?.message || err}`,
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Bundle tại ${bundlePath} phải là một đối tượng JSON.`);
  }

  const doc = parsed as Partial<HelpContentDocument>;
  if (doc.schemaVersion !== HELP_CONTENT_SCHEMA_VERSION) {
    throw new Error(
      `schemaVersion của bundle không hợp lệ: nhận "${String(doc.schemaVersion)}", yêu cầu ${HELP_CONTENT_SCHEMA_VERSION}.`,
    );
  }

  if (typeof doc.generatedFrom !== 'string' || !doc.generatedFrom.trim()) {
    throw new Error('Bundle thiếu trường generatedFrom hợp lệ.');
  }

  if (!Array.isArray(doc.articles) || !Array.isArray(doc.videos)) {
    throw new Error('Bundle phải chứa mảng articles và videos.');
  }

  return doc as HelpContentDocument;
}
