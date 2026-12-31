import { createHash } from 'node:crypto';
import { resolveContainedFile } from '../common/storage/resolve-contained-file';
import { CustomerOpeningBalancesService } from '../customers/customer-opening-balances.service';
import { dayBoundsVN, toBusinessDate } from '../common/business-date';
import { Injectable, BadRequestException, Inject, Optional, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import type { Readable } from 'stream';
import * as ExcelJS from 'exceljs';
import { MaterialsService } from '../materials/materials.service';
import { ProductsService } from '../products/products.service';
import { SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
import { SalesService } from '../sales/sales.service';
import { calculateOrderTotals } from '../sales/sales-calculation.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, EntityManager, Not, Repository } from 'typeorm';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { BOM } from '../bom/bom.entity';
import { ProductComponent } from '../products/product-component.entity';
import { Customer, CustomerType } from '../customers/customer.entity';
import { customerPhoneHash, normalizeCustomerPhone } from '../customers/customer-phone-hash';
import { loadCustomerEmailIndex, revokePortalAuth } from '../customers/customer-email-lookup';
import { normalizeCustomerEmail } from '../customers/customers.service';
import { Supplier, SupplierType } from '../suppliers/supplier.entity';
import { SystemConfig } from '../system/system-config.entity';
import { hasPrivateUpload, PRIVATE_FILE_MODULES, privateModuleFolder } from '../files/private-file-modules';
import { FILE_STORAGE, FileStorage, PRIVATE_FILE_STORAGE } from '../common/storage/file-storage.interface';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../common/tenancy/tenant-context';
import { resolveCoreAsset } from '../common/utils/asset-path.util';
import { normalizeMinStock } from '../common/utils/min-stock.util';
import { InventoryService } from '../inventory/inventory.service';
import { WarehousesService } from '../inventory/warehouses.service';

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** P16 — kết quả đọc + kiểm tra file nhập đơn hàng (dùng chung dryRun và nhập thật). */
export interface SalesImportError {
  /** Số dòng Excel (lỗi theo dòng). */
  row?: number;
  /** Các dòng Excel thuộc đơn bị lỗi (lỗi theo đơn). */
  rows?: number[];
  key?: string;
  error: string;
}

export interface SalesImportWarning {
  type: 'duplicate_row' | 'existing_order' | 'skipped_row' | 'unknown_sku';
  rows: number[];
  message: string;
  order_codes?: string[];
}

export interface SalesImportOrder {
  key: string;
  rows: number[];
  customer_code: string;
  customer_name: string | null;
  order_date: string;
  line_count: number;
  total_quantity: number;
  estimated_total: number;
  existing_order_codes: string[];
  payload: Record<string, any>;
}

interface SalesImportGroup {
  key: string;
  customerCode: string;
  orderDate: Date | null;
  deliveryDate: Date | null;
  receiverName: string | null;
  receiverPhone: string | null;
  shippingAddress: string | null;
  discountRate: number | null;
  vatRate: number | null;
  notes: string;
  items: Array<Record<string, any>>;
  validRows: number[];
  errorRows: number[];
}

interface SalesImportAnalysis {
  totalRows: number;
  orders: SalesImportOrder[];
  errors: SalesImportError[];
  warnings: SalesImportWarning[];
}

/** Số dòng Excel khác nhau bị lỗi (không tạo được), gộp lỗi theo dòng và theo đơn. */
export function countImportErrorRows(errors: SalesImportError[]): number {
  const rows = new Set<number>();
  let unlocated = 0;
  for (const e of errors) {
    if (typeof e.row === 'number') rows.add(e.row);
    else if (Array.isArray(e.rows) && e.rows.length > 0) e.rows.forEach((r) => rows.add(r));
    else unlocated++;
  }
  return rows.size + unlocated;
}

export const DEFAULT_IMPORT_MAX_ROWS = 5000;

export function getImportMaxRows(): number {
  const envVal = process.env.IMPORT_MAX_ROWS;
  if (envVal) {
    const parsed = parseInt(envVal, 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_IMPORT_MAX_ROWS;
}

@Injectable()
export class UploadService {
  constructor(
    private materialsService: MaterialsService,
    private productsService: ProductsService,
    private salesService: SalesService,
    @InjectRepository(Product) private productRepo: Repository<Product>,
    @InjectRepository(BOM) private bomRepo: Repository<BOM>,
    @InjectRepository(ProductComponent) private componentRepo: Repository<ProductComponent>,
    @InjectRepository(Customer) private customerRepo: Repository<Customer>,
    @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
    @InjectRepository(SystemConfig) private configRepo: Repository<SystemConfig>,
    @Inject(FILE_STORAGE) private readonly fileStorage: FileStorage,
    private readonly ownerScope: SalesOwnerScopeService,
    @Optional() @Inject(forwardRef(() => InventoryService)) private readonly inventoryService?: InventoryService,
    @Optional() @Inject(forwardRef(() => WarehousesService)) private readonly warehousesService?: WarehousesService,
    @Optional() private readonly customerOpeningBalancesService?: CustomerOpeningBalancesService,
    @Optional() @Inject(PRIVATE_FILE_STORAGE) private readonly privateFileStorage?: FileStorage,
    @Optional() private readonly configService?: ConfigService,
  ) { }

  private removeDiacritics(str: string): string {
    return (str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D');
  }

  private normalizeRow(row: any): Record<string, any> {
    const newRow: Record<string, any> = {};
    if (!row || typeof row !== 'object') return newRow;
    Object.keys(row).forEach(key => {
      if (key) {
        const rawKey = key.toString().trim();
        // Lowercase trim
        newRow[rawKey.toLowerCase()] = row[key];
        // Cleaned key: remove diacritics, spaces, punctuation
        const cleanKey = this.removeDiacritics(rawKey)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '');
        newRow[cleanKey] = row[key];
      }
    });
    return newRow;
  }

  // null là ô trống, NaN là ô sai. Ưu tiên nhóm nghìn nếu nhóm đầu khác 0.
  private readNumber(value: unknown, maxDecimals?: number): number | null {
    if (value == null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    if (typeof value !== 'string') return NaN;
    const text = value.trim();
    if (!text) return null;
    let normalized: string;
    if (/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(text)) {
      normalized = text.replace(/\./g, '').replace(',', '.');
    } else if (/^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(text)) {
      normalized = text.replace(/,/g, '');
    } else if (/^[+-]?(?:\d+|[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?$/.test(text)) {
      normalized = text.replace(/\s/g, '').replace(',', '.');
    } else {
      return NaN;
    }
    if (maxDecimals != null && (normalized.split('.')[1]?.length ?? 0) > maxDecimals) return NaN;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : NaN;
  }

  private optionalNumber(value: unknown): number | undefined {
    const number = this.readNumber(value);
    if (Number.isNaN(number)) throw new BadRequestException(`Số "${value}" không đúng định dạng`);
    return number ?? undefined;
  }

  private parseNumber(value: unknown, defaultVal = 0): number {
    return this.optionalNumber(value) ?? defaultVal;
  }

  private filledFields<T extends object>(fields: T): Partial<T> {
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null && v !== '')) as Partial<T>;
  }

  private parseDate(val: any): Date {
    if (!val) return new Date();
    if (val instanceof Date) return isNaN(val.getTime()) ? new Date() : val;
    if (typeof val === 'number') {
      // Excel serial date to JS Date
      const date = new Date(Math.round((val - 25569) * 86400 * 1000));
      return isNaN(date.getTime()) ? new Date() : date;
    }
    const str = val.toString().trim();
    const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmyMatch) {
      const d = parseInt(dmyMatch[1], 10);
      const m = parseInt(dmyMatch[2], 10) - 1;
      const y = parseInt(dmyMatch[3], 10);
      const parsed = new Date(y, m, d);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    const parsed = new Date(str);
    return isNaN(parsed.getTime()) ? new Date() : parsed;
  }

  async listFiles(source?: string, limit?: number, offset?: number, q?: string) {
    const needle = (q ?? '').trim().toLowerCase();
    // Không truyền limit → trả toàn bộ như cũ (tương thích nơi gọi ngoài, vd CMS); có limit → tối đa 500.
    const take = Number.isInteger(limit) && Number(limit) > 0 ? Math.min(Number(limit), 500) : Number.POSITIVE_INFINITY;
    const skip = Number.isInteger(offset) && Number(offset) > 0 ? Number(offset) : 0;
    const items = (await this.fileStorage.list?.()) ?? [];
    return items
      .filter((item) => {
        if (!/\.(jpg|jpeg|png|gif|webp|svg|ico)$/i.test(item.name)) return false;
        // CMS only sees its own files (which have no prefix) and not ERP files (which have 'erp_' prefix)
        if (source === 'cms' && item.name.startsWith('erp_')) return false;
        if (needle && !item.name.toLowerCase().includes(needle)) return false;
        return true;
      })
      .map((item) => ({
        name: item.name,
        url: item.url,
        size: item.size,
        modified: item.modified,
      }))
      .sort(
        (a, b) =>
          new Date(b.modified).getTime() - new Date(a.modified).getTime(),
      )
      .slice(skip, skip + take);
  }

  private isPrivateUploadsEnabled(): boolean {
    const val = this.configService?.get<string | boolean>('PRIVATE_UPLOADS_ENABLED');
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') return val.trim().toLowerCase() === 'true';
    return false;
  }

  private isPrivateUploadsBlockLegacy(): boolean {
    const val = this.configService
      ? this.configService.get<string | boolean>('PRIVATE_UPLOADS_BLOCK_LEGACY')
      : process.env.PRIVATE_UPLOADS_BLOCK_LEGACY;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') return val.trim().toLowerCase() === 'true';
    return false;
  }

  private privateModule(kind: 'file' | 'image', moduleParam?: string, source?: string): string | undefined {
    if (!this.isPrivateUploadsEnabled()) return undefined;
    const erp = String(source ?? '').trim().toLowerCase() === 'erp';
    const modules = String(moduleParam ?? '').toLowerCase().split(',').map(m => m.trim());
    const candidates = new Set(modules.filter(m =>
      PRIVATE_FILE_MODULES.has(m) && (kind === 'file' || (m !== 'hr' && (m !== 'sales' || erp))),
    ));
    if (candidates.size > 1 || (kind === 'file' && !candidates.size)) {
      throw new BadRequestException('Expected one private upload module');
    }
    return candidates.size ? privateModuleFolder([...candidates][0]) : undefined;
  }

  // 0. UPLOAD IMAGE
  async uploadImage(file: Express.Multer.File, source?: string, module?: string) {
    const prefix = source === 'erp' ? 'erp' : 'img';
    const folder = this.privateModule('image', module, source);
    return this.saveFile(file, prefix, true, folder); // compress images
  }

  async uploadFile(file: Express.Multer.File, source?: string, module?: string) {
    const prefix = source === 'erp' ? 'erp' : 'file';
    const folder = this.privateModule('file', module, source);
    return this.saveFile(file, prefix, true, folder); // compress if image
  }

  private async saveFile(file: Express.Multer.File, prefix: string, compressImages = true, folder?: string) {
    const usePrivate = !!folder;
    const targetStorage = usePrivate ? this.privateFileStorage : this.fileStorage;
    if (!targetStorage) {
      throw new Error('Private file storage is not configured');
    }
    // Check if file is an image
    const ext = path.extname(file.originalname).toLowerCase();
    const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext);
    const isWatermarkable = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext); // Exclude GIF

    let buffer = file.buffer;
    let finalExt = ext;

    // Compress image if applicable
    if (isImage && compressImages && buffer.length > 50 * 1024) { // Only compress if > 50KB
      try {
        const sharp = require('sharp');

        const sharpInstance = sharp(buffer).withMetadata().resize(1920, 1920, {
          fit: 'inside',
          withoutEnlargement: true
        });

        if (ext === '.png') {
          sharpInstance.png({ compressionLevel: 9 });
        } else if (ext === '.webp') {
          sharpInstance.webp({ quality: 80 });
        } else if (ext === '.gif') {
          sharpInstance.gif();
        } else {
          sharpInstance.jpeg({ quality: 80 });
          finalExt = '.jpg';
        }

        const compressed = await sharpInstance.toBuffer();

        // Use compressed only if smaller
        if (compressed.length < buffer.length) {
          buffer = compressed;
          console.log(`Image compressed: ${file.originalname} ${file.buffer.length} -> ${buffer.length} bytes (${Math.round((1 - buffer.length / file.buffer.length) * 100)}% saved)`);
        } else {
          finalExt = ext; // Revert extension if compression didn't help
        }
      } catch (err) {
        console.warn('Image compression failed, using original:', err.message);
        // Keep original buffer if compression fails
      }
    }

    // Preserve original filename (sanitize special chars, keep readable)
    const originalName = path.basename(file.originalname, ext);
    let safeName = originalName
      .normalize('NFC')                           // normalize unicode
      .replace(/[<>:"\/\\|?*]/g, '')              // remove filesystem-unsafe chars
      .replace(/\s+/g, '_')                      // spaces -> underscores
      .substring(0, 100);                        // limit length

    if (usePrivate) {
      safeName = safeName.replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.{2,}|\.+$/g, '_') || 'file';
      finalExt = finalExt.replace(/[^A-Za-z0-9._-]/g, '_');
    }

    // Add prefix for ERP uploads
    if (prefix === 'erp') {
      safeName = `erp_${safeName}`;
    }

    if (folder) {
      const { tenantId } = TenantContext.current();
      const tenantPrefix = tenantId === DEFAULT_TENANT_CONTEXT.tenantId ? '' : tenantId + '/';
      safeName = tenantPrefix + folder + '/' + safeName;
    }
    let filename = `${safeName}${finalExt}`;

    // If file already exists in current tenant storage, append timestamp to avoid overwrite
    if (targetStorage.exists && (await targetStorage.exists(filename))) {
      filename = `${safeName}_${Date.now()}${finalExt}`;
    }

    const meta = {
      contentType: file.mimetype,
      originalName: file.originalname,
    };

    if (usePrivate) {
      const putResult = await targetStorage.put(filename, buffer, meta);
      return { url: putResult.url, key: putResult.key };
    }

    // Save original to _originals/ (for watermark regeneration)
    if (isWatermarkable) {
      await targetStorage.put(`_originals/${filename}`, buffer, meta);
    }

    let putResult: { key: string; url: string };

    // Apply watermark if enabled and image qualifies
    if (isWatermarkable) {
      // 1. General watermark
      let generalBuffer = buffer;
      try {
        generalBuffer = await this.applyWatermark(buffer, 'watermark_config');
      } catch (err) {
        console.warn('General watermark failed, using original:', err.message);
      }
      putResult = await targetStorage.put(filename, generalBuffer, meta);

      // 2. B2B watermark
      let b2bBuffer = buffer;
      try {
        b2bBuffer = await this.applyWatermark(buffer, 'watermark_b2b_config');
      } catch (err) {
        console.warn('B2B watermark failed, using original:', err.message);
      }
      await targetStorage.put(`_b2b/${filename}`, b2bBuffer, meta);
    } else {
      putResult = await targetStorage.put(filename, buffer, meta);
    }

    return { url: putResult.url, key: putResult.key };
  }

  private isPublicFilename(name: string): boolean {
    return !!name && !/[\\/:\x00]|%[0-9a-f]{2}/i.test(name)
      && !/^[. ]+$/.test(name) && !/^_originals[. ]*$/i.test(name);
  }

  private async existsInPrivateStorage(key: string): Promise<boolean> {
    if (!this.privateFileStorage || !key || key === '.' || key === '..') {
      return false;
    }
    try {
      if (typeof this.privateFileStorage.exists === 'function') {
        return await this.privateFileStorage.exists(key);
      }
      const stored = await this.privateFileStorage.get(key);
      if (stored) {
        stored.stream?.destroy?.();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  private async isBlockedLegacyFile(safeName: string) {
    return this.isPrivateUploadsBlockLegacy() && (await hasPrivateUpload(safeName, key => this.existsInPrivateStorage(key)));
  }

  // Helper to serve file
  async serveFile(filename: string, res: any) {
    res.set('X-Content-Type-Options', 'nosniff');
    if (!this.isPublicFilename(filename)) return res.status(404).send('File not found');
    const safeName = filename;

    if (await this.isBlockedLegacyFile(safeName)) {
      return res.status(404).send('File not found');
    }

    const stored = await this.fileStorage.get(safeName);
    if (stored) {
      const ext = path.extname(safeName).toLowerCase();
      const isImage = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'].includes(ext);

      res.set('Content-Type', stored.contentType || 'application/octet-stream');
      if (stored.size !== undefined) {
        res.set('Content-Length', stored.size);
      }
      res.set('Content-Disposition', isImage ? 'inline' : `attachment; filename="${safeName}"`);
      res.set('Cache-Control', 'public, max-age=86400'); // Cache 1 day
      res.set('Access-Control-Allow-Origin', '*'); // CORS - allow all origins
      res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.set('Access-Control-Allow-Headers', '*');

      return stored.stream.pipe(res);
    }

    // Legacy fallback: Check 'frontend/public/uploads' ONLY for default tenant (single-tenant/dev)
    if (TenantContext.current().tenantId === DEFAULT_TENANT_CONTEXT.tenantId) {
      const fallbackDir = resolveCoreAsset(path.join('frontend', 'public', 'uploads'), __dirname);
      const file = await resolveContainedFile(fallbackDir, safeName);
      if (file) {
        const { path: fallbackPath, stat } = file;
        const ext = path.extname(safeName).toLowerCase();
        const mimeTypes: Record<string, string> = {
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.gif': 'image/gif',
          '.webp': 'image/webp',
        };
        const contentType = mimeTypes[ext] || 'application/octet-stream';
        res.set('Content-Type', contentType);
        res.set('Content-Length', stat.size);
        res.set('Access-Control-Allow-Origin', '*');
        const stream = fs.createReadStream(fallbackPath);
        return stream.pipe(res);
      }
    }

    return res.status(404).send('File not found');
  }

  // Helper to delete file physically
  async deleteFile(filename: string) {
    // Security: Prevent path traversal
    const safeName = path.basename(filename);

    const deleted = await this.fileStorage.delete(safeName);
    if (deleted) {
      return { success: true, message: 'File deleted' };
    }

    // Legacy fallback ONLY for default tenant
    if (TenantContext.current().tenantId === DEFAULT_TENANT_CONTEXT.tenantId) {
      const fallbackDir = resolveCoreAsset(path.join('frontend', 'public', 'uploads'), __dirname);
      const fallbackPath = path.join(fallbackDir, safeName);
      if (fs.existsSync(fallbackPath)) {
        fs.unlinkSync(fallbackPath);
        return { success: true, message: 'File deleted (legacy path)' };
      }
    }

    // File not found - still return success (idempotent delete)
    return { success: true, message: 'File not found, already deleted' };
  }

  // ============================================
  // WATERMARK METHODS
  // ============================================

  async getWatermarkConfig(configKey: string = 'watermark_config'): Promise<{ enabled: boolean; position: string; opacity: number; sizeRatio: number; imageFile: string }> {
    try {
      const config = await this.configRepo.findOne({ where: { key: configKey } });
      if (config && config.value) {
        return JSON.parse(config.value);
      }
    } catch (e) {
      console.warn(`Failed to load ${configKey}:`, e.message);
    }
    return { enabled: false, position: 'southeast', opacity: 0.4, sizeRatio: 0.25, imageFile: '' };
  }

  async saveWatermarkConfig(cfg: any, configKey: string = 'watermark_config'): Promise<{ success: boolean }> {
    const value = JSON.stringify(cfg);
    const existing = await this.configRepo.findOne({ where: { key: configKey } });
    if (existing) {
      existing.value = value;
      await this.configRepo.save(existing);
    } else {
      await this.configRepo.save({ key: configKey, value, description: `${configKey} configuration` });
    }
    return { success: true };
  }

  async setWatermarkImage(file: Express.Multer.File, configKey: string = 'watermark_config'): Promise<{ url: string; key: string }> {
    const filename = configKey === 'watermark_b2b_config' ? '_watermark_b2b.png' : '_watermark.png';
    const putResult = await this.fileStorage.put(filename, file.buffer, {
      contentType: file.mimetype || 'image/png',
      originalName: file.originalname,
    });

    // Update config with filename
    const config = await this.getWatermarkConfig(configKey);
    config.imageFile = filename;
    config.enabled = true;
    await this.saveWatermarkConfig(config, configKey);

    return { url: putResult.url, key: putResult.key };
  }

  private async applyWatermark(imageBuffer: Buffer, configKey: string = 'watermark_config'): Promise<Buffer> {
    const sharp = require('sharp');

    const config = await this.getWatermarkConfig(configKey);
    if (!config.enabled || !config.imageFile) return imageBuffer;

    const wmStored = await this.fileStorage.get(config.imageFile);
    if (!wmStored) return imageBuffer;
    const watermarkBuffer = await streamToBuffer(wmStored.stream);

    // Get image dimensions — skip small images
    const metadata = await sharp(imageBuffer).metadata();
    const imgWidth = metadata.width || 0;
    const imgHeight = metadata.height || 0;
    if (imgWidth < 150 || imgHeight < 150) return imageBuffer; // Skip small images

    // Resize watermark proportionally
    const wmWidth = Math.max(80, Math.round(imgWidth * (config.sizeRatio || 0.25)));
    const opacity = Math.max(0.05, Math.min(1, config.opacity || 0.4));

    // Create semi-transparent watermark
    const watermarkResized = await sharp(watermarkBuffer)
      .resize(wmWidth, null, { fit: 'inside', withoutEnlargement: true })
      .toBuffer();

    // Apply opacity using a transparent overlay
    const wmMeta = await sharp(watermarkResized).metadata();
    const opacityOverlay = Buffer.from(
      `<svg width="${wmMeta.width}" height="${wmMeta.height}"><rect width="100%" height="100%" fill-opacity="${opacity}" fill="white"/></svg>`
    );
    const watermarkWithOpacity = await sharp(watermarkResized)
      .composite([{ input: opacityOverlay, blend: 'dest-in' }])
      .png()
      .toBuffer();

    // Map position string to sharp gravity
    const gravityMap: Record<string, string> = {
      'northwest': 'northwest', 'north': 'north', 'northeast': 'northeast',
      'west': 'west', 'center': 'centre', 'east': 'east',
      'southwest': 'southwest', 'south': 'south', 'southeast': 'southeast',
    };
    const gravity = gravityMap[config.position] || 'southeast';

    // Composite onto original image
    const result = await sharp(imageBuffer)
      .withMetadata()
      .composite([{
        input: watermarkWithOpacity,
        gravity: gravity as any,
      }])
      .toBuffer();

    console.log(`Watermark applied: ${imgWidth}x${imgHeight}, wm=${wmWidth}px, opacity=${opacity}, pos=${gravity}`);
    return result;
  }

  async serveB2BFile(filename: string, res: any) {
    res.set('X-Content-Type-Options', 'nosniff');
    if (!this.isPublicFilename(filename)) return res.status(404).send('File not found');
    const safeName = filename;
    if (await this.isBlockedLegacyFile(safeName)) return res.status(404).send('File not found');
    const stored = await this.fileStorage.get(`_b2b/${safeName}`);

    if (stored) {
      res.set('Content-Type', stored.contentType || 'application/octet-stream');
      if (stored.size !== undefined) {
        res.set('Content-Length', stored.size);
      }
      res.set('Cache-Control', 'public, max-age=86400');
      res.set('Access-Control-Allow-Origin', '*');
      return stored.stream.pipe(res);
    }

    // Fallback to regular file if no B2B specific version exists
    return this.serveFile(filename, res);
  }

  async regenerateAllWatermarks(): Promise<{ processed: number; skipped: number; errors: string[] }> {
    const sharp = require('sharp');

    const errors: string[] = [];
    let processed = 0;
    let skipped = 0;

    let originals = ((await this.fileStorage.list?.('_originals')) ?? []).filter(
      (item) => /\.(jpg|jpeg|png|webp)$/i.test(item.name),
    );

    // If no originals exist yet, copy current images to _originals first
    if (originals.length === 0) {
      const files = ((await this.fileStorage.list?.()) ?? []).filter(
        (item) =>
          /\.(jpg|jpeg|png|webp)$/i.test(item.name) &&
          !item.name.startsWith('_'),
      );
      for (const f of files) {
        try {
          const existing = await this.fileStorage.get(f.name);
          if (existing) {
            const buf = await streamToBuffer(existing.stream);
            await this.fileStorage.put(`_originals/${f.name}`, buf, {
              contentType: existing.contentType,
            });
          }
        } catch (e: any) {
          errors.push(`Copy failed: ${f.name} - ${e.message}`);
        }
      }
      originals = ((await this.fileStorage.list?.('_originals')) ?? []).filter(
        (item) => /\.(jpg|jpeg|png|webp)$/i.test(item.name),
      );
    }

    for (const item of originals) {
      const filename = item.name;
      try {
        const origStored = await this.fileStorage.get(`_originals/${filename}`);
        if (!origStored) continue;
        const originalBuffer = await streamToBuffer(origStored.stream);

        // Check dimensions — skip small images
        const meta = await sharp(originalBuffer).metadata();
        if ((meta.width || 0) < 150 || (meta.height || 0) < 150) {
          skipped++;
          continue;
        }

        const generalWatermarked = await this.applyWatermark(originalBuffer, 'watermark_config');
        await this.fileStorage.put(filename, generalWatermarked, {
          contentType: origStored.contentType,
        });

        const b2bWatermarked = await this.applyWatermark(originalBuffer, 'watermark_b2b_config');
        await this.fileStorage.put(`_b2b/${filename}`, b2bWatermarked, {
          contentType: origStored.contentType,
        });
        processed++;
      } catch (e: any) {
        errors.push(`${filename}: ${e.message}`);
      }
    }

    return { processed, skipped, errors };
  }

  private identifierKind(header: string) {
    const key = this.removeDiacritics(header).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (['phone', 'sdt', 'dienthoai', 'receiverphone', 'sdtnhan', 'dienthoainhan'].includes(key)) return 'phone';
    if (['code', 'ma', 'manl', 'manguyenlieu', 'materialcode', 'sku', 'masp', 'masanpham',
      'productsku', 'parentsku', 'mabosp', 'maspcha', 'mame', 'mabocombo', 'childsku',
      'maspcon', 'macon', 'mathanhphan', 'customercode', 'makh', 'makhachhang', 'mancc',
      'manhacungcap'].includes(key)) return 'code';
    if (['taxcode', 'tax', 'mst', 'masothue'].includes(key)) return 'tax';
    return null;
  }

  private formatIdentifier(value: number, format: string, kind: string): string {
    const sections = (format || 'General').split(';');
    const mask = value === 0 ? sections[2] ?? sections[0] : sections[0];
    if (!Number.isSafeInteger(value)) throw new Error('Mã dạng số không hợp lệ');
    let text = String(value);
    // Chỉ mặt nạ có nhóm số 0 (0000) mới làm mã hiển thị khác giá trị; #,##0 hay 0.00 thì lấy nguyên số.
    if (/00/.test(mask.replace(/\.0+/g, ''))) {
      // ExcelJS không áp dụng numFmt vào cell.text.
      const parts: string[] = mask.match(/"[^"]*"|\\.|./g) ?? [];
      if (!parts.includes('0') || parts.some(p => !/^(?:0|[- ()+]|"[^"]*"|\\.)$/.test(p))) {
        throw new Error('Không đọc được định dạng mã, hãy dùng Text');
      }
      const digits = String(Math.abs(value)).split('');
      const rendered = parts.reverse().map(p => {
        if (p === '0') return digits.pop() ?? '0';
        if (p.startsWith('"')) return p.slice(1, -1);
        return p.startsWith('\\') ? p.slice(1) : p;
      });
      text = (value < 0 ? '-' : '') + digits.join('') + rendered.reverse().join('');
    }
    // Ô số làm mất số 0 đầu: SĐT di động và MST (10 số) còn 9 chữ số.
    const lostZero = (kind === 'phone' && /^[35789]\d{8}$/.test(text)) || (kind === 'tax' && /^\d{9}$/.test(text));
    return lostZero ? '0' + text : text;
  }

  private async readExcelSheet(buffer: Buffer) {
    if (
      !buffer ||
      !Buffer.isBuffer(buffer) ||
      buffer.length < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    ) {
      throw new BadRequestException(
        'Chỉ hỗ trợ .xlsx (Excel 2007+). File .xls hãy mở và Lưu thành .xlsx',
      );
    }

    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as any);
    } catch (err: any) {
      console.error('Lỗi khi đọc file Excel:', err?.message || err);
      throw new BadRequestException('File Excel không hợp lệ hoặc bị lỗi.');
    }
    const worksheet = workbook.worksheets[0];
    const date1904 = workbook.properties.date1904 === true;

    const maxRows = getImportMaxRows();
    if (worksheet && worksheet.rowCount - 1 > maxRows) {
      throw new BadRequestException(`Số dòng vượt quá giới hạn cho phép (${maxRows} dòng).`);
    }

    const rows: Array<{ row: number; values: Record<string, any>; cellError?: string }> = [];
    if (!worksheet) return { date1904, rows };
    const headers = new Map<number, { name: string; kind: string | null }>();
    worksheet.getRow(1).eachCell((cell, col) => {
      const name = String(cell.value ?? '').trim();
      if (name) headers.set(col, { name, kind: this.identifierKind(name) });
    });

    for (let r = 2; r <= worksheet.rowCount; r++) {
      const rowObj: Record<string, any> = {};
      let hasValue = false;
      let cellError: string | undefined;
      worksheet.getRow(r).eachCell((cell, col) => {
        const header = headers.get(col);
        try {
          let val = cell.value;
          if (val && typeof val === 'object' && ('formula' in val || 'sharedFormula' in val)) {
            val = val.result;
            if (val == null) throw new Error('Công thức chưa có kết quả');
          }
          if (val && typeof val === 'object') {
            if ('error' in val) throw new Error(val.error);
            if ('richText' in val) val = val.richText.map(item => item.text).join('');
            else if ('text' in val) val = val.text;
          }
          if (val == null || (typeof val === 'string' && !val.trim())) return;
          hasValue = true;
          if (!header) return;
          if (header.kind && typeof val !== 'string' && typeof val !== 'number') {
            throw new Error('Định danh phải là chữ hoặc số');
          }
          if (header.kind && typeof val === 'number') {
            val = this.formatIdentifier(val, cell.numFmt, header.kind);
          }
          rowObj[header.name] = val;
        } catch (error: any) {
          hasValue = true;
          cellError ??= 'Ô ' + cell.address + ': ' + error.message;
        }
      });
      if (hasValue) {
        if (rows.length >= maxRows) {
          throw new BadRequestException(`Số dòng vượt quá giới hạn cho phép (${maxRows} dòng).`);
        }
        rows.push({ row: r, values: rowObj, cellError });
      }
    }
    return { date1904, rows };
  }

  private round2(value: number): number {
    return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
  }

  private extractMinStock(row: Record<string, any>) {
    const raw = row['minstock'] ?? row['tontoithieu'] ?? row['muctontoithieu'] ?? row['tonkhotoithieu'];
    return normalizeMinStock(this.optionalNumber(raw));
  }

  private extractOptionalStockQty(row: Record<string, any>): number | null {
    const rawQty = row['quantityinstock'] ?? row['qty'] ?? row['ton'] ?? row['tonkho'] ?? row['soluong'];
    if (rawQty === undefined || rawQty === null || String(rawQty).trim() === '') {
      return null;
    }
    return this.parseNumber(rawQty, 0);
  }

  private async runRowTransaction<T>(
    repo: Repository<any>,
    work: (manager?: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (typeof repo?.manager?.transaction === 'function') {
      return repo.manager.transaction((manager) => work(manager));
    }
    return work(undefined);
  }

  private async resolveDefaultWarehouseCode(
    itemType: 'PRODUCT' | 'MATERIAL',
    productType?: string,
    manager?: EntityManager,
  ): Promise<string | null> {
    if (!this.inventoryService || !this.warehousesService) return null;

    if (typeof this.warehousesService.resolveDefaultWarehouseCode === 'function') {
      return this.warehousesService.resolveDefaultWarehouseCode(itemType, productType, manager);
    }

    const isSemiFinished =
      itemType === 'PRODUCT' && String(productType || '').trim().toUpperCase() === 'SEMI_FINISHED';
    const preferredCode =
      itemType === 'MATERIAL' ? 'KHO_NPL' : isSemiFinished ? 'KHO_BTP' : 'KHO_TP';
    const preferredType =
      itemType === 'MATERIAL' ? 'RAW_MATERIAL' : isSemiFinished ? 'SEMI_FINISHED' : 'FINISHED_GOODS';

    const isUsable = (wh: { code?: string; type?: string; is_active?: boolean; allowed_types?: string[] } | null | undefined) => {
      if (!wh || !wh.is_active || !wh.code) return false;
      const allowed =
        Array.isArray(wh.allowed_types) && wh.allowed_types.length > 0
          ? wh.allowed_types
          : ['PRODUCT', 'MATERIAL'];
      return allowed.includes(itemType);
    };

    if (typeof this.warehousesService.findByCode === 'function') {
      const preferred = await this.warehousesService.findByCode(preferredCode, manager, Boolean(manager));
      if (isUsable(preferred)) return preferred!.code;

      if (typeof this.warehousesService.list === 'function') {
        const activeList = await this.warehousesService.list({ activeOnly: true, includeSample: false });
        const byType = activeList.find((w) => w.type === preferredType && isUsable(w));
        if (byType) return byType.code;
      }
    }

    return null;
  }

  private warnIfExistingStockDiffers(params: {
    rowIdx: number;
    code: string;
    parsedQtyInStock: number | null;
    existingQtyInStock: unknown;
    warnings: Array<{ row: number; code: string; warning: string }>;
  }): void {
    const { rowIdx, code, parsedQtyInStock, existingQtyInStock, warnings } = params;
    if (parsedQtyInStock === null) return;
    if (this.round2(parsedQtyInStock) !== this.round2(Number(existingQtyInStock ?? 0))) {
      warnings.push({
        row: rowIdx,
        code,
        warning: `Bỏ qua tồn kho của mã ${code} — dùng phiếu kiểm kê/điều chỉnh để đổi tồn`,
      });
    }
  }

  private async applyNewItemOpeningStock(params: {
    itemType: 'PRODUCT' | 'MATERIAL';
    itemId: number;
    itemCode: string;
    qtyInStock: number | null;
    defaultWarehouse: string | null;
    rowIdx: number;
    warnings: Array<{ row: number; code: string; warning: string }>;
    manager?: EntityManager;
  }): Promise<void> {
    const { itemType, itemId, itemCode, qtyInStock, defaultWarehouse, rowIdx, warnings, manager } = params;
    if (qtyInStock === null || qtyInStock <= 0) return;

    if (!defaultWarehouse || !this.inventoryService) {
      warnings.push({
        row: rowIdx,
        code: itemCode,
        warning: `Không xác định được kho mặc định cho mã ${itemCode} — đã tạo với tồn 0, vui lòng nhập tồn đầu kỳ qua phiếu kho`,
      });
      return;
    }

    const itemLabel = itemType === 'MATERIAL' ? 'nguyên liệu' : 'sản phẩm';
    await this.inventoryService.adjustStock(
      'OPENING',
      itemType,
      itemId,
      qtyInStock,
      `IMPORT-EXCEL-${itemCode}`,
      `Tồn đầu kỳ khi import Excel ${itemLabel}`,
      defaultWarehouse,
      'Import Excel',
      manager,
    );
  }

  // 1. IMPORT NGUYEN LIEU
  async importMaterials(buffer: Buffer, canWriteCost = true) {
    const { rows } = await this.readExcelSheet(buffer);
    let count = 0;
    const errors: any[] = [];
    const warnings: { row: number; code: string; warning: string }[] = [];

    for (const { row: rowIdx, values: rawRow, cellError } of rows) {
      const row = this.normalizeRow(rawRow);
      try {
        if (cellError) throw new BadRequestException(cellError);
        const code = row['code'] ?? row['ma'] ?? row['manl'] ?? row['manguyenlieu'] ?? row['materialcode'];
        if (!code) throw new BadRequestException('Thiếu mã (Code)');

        const unit = (row['unit'] ?? row['dvt'] ?? row['dvttieuhao'] ?? row['donvitinh'] ?? '').toString().trim();
        const purchaseUnit = (row['purchaseunit'] ?? row['purchase_unit'] ?? row['dvtmua'] ?? row['dvtmuahang'] ?? '').toString().trim();
        const conversionFactor = this.optionalNumber(row['conversionfactor'] ?? row['conversion_factor'] ?? row['heso'] ?? row['hesoquydoi'] ?? row['quydoi']);
        const costPerUnit = this.optionalNumber(row['costperunit'] ?? row['cost_per_unit'] ?? row['price'] ?? row['gia'] ?? row['dongia'] ?? row['giamua']);
        const costPrice = this.optionalNumber(row['costprice'] ?? row['cost_price'] ?? row['giavon'] ?? row['gia_von']);
        const parsedQtyInStock = this.extractOptionalStockQty(row);
        const supplierName = (row['supplier'] ?? row['suppliername'] ?? row['supplier_name'] ?? row['ncc'] ?? row['nhacungcap'] ?? '').toString().trim() || null;

        const matCode = code.toString().trim();
        const matData: Partial<Material> = {
          code: matCode,
          min_stock: this.extractMinStock(row) ?? null,
          name: (row['name'] ?? row['ten'] ?? row['tennguyenlieu'] ?? '').toString().trim(),
          category: (row['category'] ?? row['nhom'] ?? row['nhomnguyenlieu'] ?? '').toString().trim(),
          material_type: (row['materialtype'] ?? row['material_type'] ?? row['type'] ?? row['loai'] ?? row['loainguyenlieu'] ?? '').toString().trim(),
          unit: unit,
          purchase_unit: purchaseUnit,
          conversion_factor: conversionFactor,
          supplier_name: supplierName
        };

        if (canWriteCost) {
          matData.cost_per_unit = costPerUnit;
          matData.cost_price = costPrice;
        }

        const existing = await this.materialsService.findOneByCode(matCode);
        if (existing) {
          this.warnIfExistingStockDiffers({
            rowIdx,
            code: matCode,
            parsedQtyInStock,
            existingQtyInStock: existing.quantity_in_stock,
            warnings,
          });
          await this.materialsService.materialRepo.update(existing.id, this.filledFields(matData));
        } else {
          if (parsedQtyInStock !== null && parsedQtyInStock < 0) {
            throw new BadRequestException('Số lượng tồn ban đầu không được âm');
          }
          await this.runRowTransaction(this.materialsService.materialRepo, async (manager) => {
            const defaultWarehouse =
              parsedQtyInStock !== null && parsedQtyInStock > 0
                ? await this.resolveDefaultWarehouseCode('MATERIAL', undefined, manager)
                : null;
            const matRepo = manager ? manager.getRepository(Material) : this.materialsService.materialRepo;
            const saved = await matRepo.save({
              ...matData,
              name: matData.name || 'No Name',
              category: matData.category || 'General',
              material_type: matData.material_type || 'General',
              unit: unit || 'pcs',
              purchase_unit: purchaseUnit || unit || 'pcs',
              conversion_factor: conversionFactor ?? 1,
              ...(canWriteCost ? { cost_per_unit: costPerUnit ?? 0, cost_price: costPrice ?? costPerUnit ?? 0 } : {}),
              quantity_in_stock: 0,
            });
            await this.applyNewItemOpeningStock({
              itemType: 'MATERIAL',
              itemId: saved.id,
              itemCode: matCode,
              qtyInStock: parsedQtyInStock,
              defaultWarehouse,
              rowIdx,
              warnings,
              manager,
            });
          });
        }
        count++;
      } catch (e: any) {
        errors.push({ row: rowIdx, code: rawRow['Code'] || rawRow['Mã'] || rawRow['code'], error: e.message });
      }
    }
    return { message: `Imported ${count} nguyên liệu`, count, errors, warnings };
  }

  // 2. IMPORT SAN PHAM
  async importProducts(buffer: Buffer, canWriteCost = true) {
    const { rows } = await this.readExcelSheet(buffer);
    let count = 0;
    const errors: any[] = [];
    const warnings: { row: number; code: string; warning: string }[] = [];

    for (const { row: rowIdx, values: rawRow, cellError } of rows) {
      const row = this.normalizeRow(rawRow);
      try {
        if (cellError) throw new BadRequestException(cellError);
        const sku = row['sku'] ?? row['ma'] ?? row['masp'] ?? row['masanpham'] ?? row['productsku'];
        if (!sku) throw new BadRequestException('Thiếu SKU');

        const attributes = {
          color: (row['color'] ?? row['mau'] ?? row['mausac'] ?? '').toString().trim(),
          size: (row['size'] ?? row['kichthuoc'] ?? row['quycachsize'] ?? '').toString().trim(),
          fabric: (row['fabric'] ?? row['chatlieu'] ?? row['vai'] ?? '').toString().trim()
        };

        const rawTags = row['tags'] ?? row['tag'] ?? row['the'];
        let tags: string[] = [];
        if (Array.isArray(rawTags)) {
          tags = rawTags;
        } else if (typeof rawTags === 'string') {
          tags = rawTags.split(',').map(t => t.trim()).filter(Boolean);
        }

        const basePrice = this.optionalNumber(row['baseprice'] ?? row['base_price'] ?? row['price'] ?? row['gia'] ?? row['giaban'] ?? row['dongia']);
        const costPrice = this.optionalNumber(row['costprice'] ?? row['cost_price'] ?? row['giavon'] ?? row['gia_von']);
        const profitMargin = this.optionalNumber(row['profitmargin'] ?? row['profit_margin'] ?? row['loinhuan'] ?? row['margin']);
        const parsedQtyInStock = this.extractOptionalStockQty(row);

        const customerDesc = (row['customerdescription'] ?? row['customer_description'] ?? row['motakhachhang'] ?? row['motabaogia'] ?? row['mota'] ?? '').toString().trim() || null;
        const processingDesc = (row['processingdescription'] ?? row['processing_description'] ?? row['motagiacong'] ?? row['quycachgiacong'] ?? '').toString().trim() || null;
        const vatDesc = (row['vatdescription'] ?? row['vat_description'] ?? row['motavat'] ?? row['tenvat'] ?? '').toString().trim() || null;
        const imageUrl = (row['imageurl'] ?? row['image_url'] ?? row['image'] ?? row['hinhanh'] ?? row['anh'] ?? '').toString().trim() || null;
        const websiteDisplayName = (row['websitedisplayname'] ?? row['website_display_name'] ?? row['tenwebsite'] ?? '').toString().trim() || null;

        const productSku = sku.toString().trim();
        const productData: any = {
          sku: productSku,
          name: (row['name'] ?? row['ten'] ?? row['tensp'] ?? row['tensanpham'] ?? '').toString().trim(),
          category: (row['category'] ?? row['nhom'] ?? row['nhomsp'] ?? '').toString().trim(),
          product_type: (row['producttype'] ?? row['product_type'] ?? row['type'] ?? row['loai'] ?? row['loaisp'] ?? '').toString().trim(),
          unit: (row['unit'] ?? row['dvt'] ?? row['donvitinh'] ?? '').toString().trim(),
          base_price: basePrice,
          customer_description: customerDesc,
          processing_description: processingDesc,
          vat_description: vatDesc,
          image_url: imageUrl,
          tags: tags,
          attributes: attributes,
        };

        if (canWriteCost) {
          productData.cost_price = costPrice;
          productData.profit_margin = profitMargin;
        }

        if (websiteDisplayName) productData.website_display_name = websiteDisplayName;

        const existing = await this.productsService.findOneBySku(productSku);
        const minStock = this.extractMinStock(row);
        if ([productData.product_type, existing?.product_type].some(type => type?.trim().toUpperCase() === 'COMBO')) {
          if (minStock != null) {
            warnings.push({ row: rowIdx, code: productSku, warning: 'Bỏ qua mức tồn tối thiểu của sản phẩm COMBO' });
          }
        } else {
          productData.min_stock = minStock ?? null;
        }
        if (existing) {
          this.warnIfExistingStockDiffers({
            rowIdx,
            code: productSku,
            parsedQtyInStock,
            existingQtyInStock: existing.quantity_in_stock,
            warnings,
          });
          const changes = this.filledFields(attributes);
          if (Object.keys(changes).length) productData.attributes = { ...existing.attributes, ...changes };
          else delete productData.attributes;
          if (!tags.length) delete productData.tags;
          await this.productRepo.update(existing.id, this.filledFields(productData));
        } else {
          if (parsedQtyInStock !== null && parsedQtyInStock < 0) {
            throw new BadRequestException('Số lượng tồn ban đầu không được âm');
          }
          productData.name ||= 'No Name';
          productData.category ||= 'General';
          productData.product_type ||= 'Finished';
          productData.unit ||= 'cai';
          productData.base_price ??= 0;
          productData.is_active = true;
          if (canWriteCost) {
            productData.cost_price ??= 0;
            productData.profit_margin = profitMargin != null && profitMargin > 0 ? profitMargin : null;
          }
          await this.runRowTransaction(this.productRepo, async (manager) => {
            const defaultWarehouse =
              parsedQtyInStock !== null && parsedQtyInStock > 0
                ? await this.resolveDefaultWarehouseCode('PRODUCT', productData.product_type, manager)
                : null;
            const prodRepo = manager ? manager.getRepository(Product) : this.productRepo;
            const saved = await prodRepo.save({ ...productData, quantity_in_stock: 0 });
            await this.applyNewItemOpeningStock({
              itemType: 'PRODUCT',
              itemId: saved.id,
              itemCode: productSku,
              qtyInStock: parsedQtyInStock,
              defaultWarehouse,
              rowIdx,
              warnings,
              manager,
            });
          });
        }
        count++;
      } catch (e: any) {
        errors.push({ row: rowIdx, sku: rawRow['SKU'] || rawRow['Mã'] || rawRow['sku'], error: e.message });
      }
    }
    return { message: `Imported ${count} sản phẩm`, count, errors, warnings };
  }

  // 3. IMPORT BOM
  async importBoms(buffer: Buffer) {
    const { rows } = await this.readExcelSheet(buffer);
    let count = 0;
    const errors: any[] = [];

    for (const { row: rowIdx, values: rawRow, cellError } of rows) {
      const row = this.normalizeRow(rawRow);
      try {
        if (cellError) throw new BadRequestException(cellError);
        const sku = (row['productsku'] || row['masp'] || row['sku'] || row['masanpham'] || '').toString().trim();
        const matCode = (row['materialcode'] || row['manl'] || row['code'] || row['manguyenlieu'] || '').toString().trim();
        const qty = this.parseNumber(row['quantity'] ?? row['sl'] ?? row['dinhmuc'] ?? row['soluong'], 0);
        const waste = this.parseNumber(row['waste'] ?? row['haohut'] ?? row['wastepercent'] ?? row['waste_percent'] ?? row['tylehaohut'], 0);
        const note = (row['note'] || row['ghichu'] || row['diengiai'] || '').toString().trim() || null;

        if (!sku || !matCode) {
          errors.push({ row: rowIdx, error: 'Thiếu Mã SP (ProductSKU) hoặc Mã NL (MaterialCode)' });
          continue;
        }

        const product = await this.productsService.findOneBySku(sku);
        if (!product) {
          errors.push({ row: rowIdx, error: `Không tìm thấy sản phẩm với SKU: ${sku}` });
          continue;
        }

        const material = await this.materialsService.findOneByCode(matCode);
        if (!material) {
          errors.push({ row: rowIdx, error: `Không tìm thấy nguyên liệu với Mã: ${matCode}` });
          continue;
        }

        const existingBom = await this.bomRepo.findOne({ where: { product_id: product.id, material_id: material.id } });
        if (existingBom) {
          existingBom.quantity = qty;
          existingBom.waste_percent = waste;
          if (note !== null) existingBom.note = note;
          await this.bomRepo.save(existingBom);
        } else {
          const newBom = new BOM();
          newBom.product = product;
          newBom.product_id = product.id;
          newBom.material = material;
          newBom.material_id = material.id;
          newBom.quantity = qty;
          newBom.waste_percent = waste;
          newBom.note = note;
          await this.bomRepo.save(newBom);
        }
        count++;
      } catch (e: any) {
        errors.push({ row: rowIdx, error: e.message });
      }
    }
    return { message: `Imported ${count} dòng định mức BOM`, count, errors };
  }

  // 4. IMPORT COMBOS
  async importCombos(buffer: Buffer) {
    const { rows } = await this.readExcelSheet(buffer);
    let count = 0;
    const errors: any[] = [];

    for (const { row: rowIdx, values: rawRow, cellError } of rows) {
      const row = this.normalizeRow(rawRow);
      try {
        if (cellError) throw new BadRequestException(cellError);
        const parentSku = (row['parentsku'] || row['mabosp'] || row['maspcha'] || row['mame'] || row['mabocombo'] || '').toString().trim();
        const childSku = (row['childsku'] || row['maspcon'] || row['macon'] || row['mathanhphan'] || '').toString().trim();
        const qty = this.parseNumber(row['quantity'] ?? row['sl'] ?? row['soluong']);
        if (qty <= 0) throw new BadRequestException('Số lượng combo (Quantity) phải lớn hơn 0');
        const sortOrder = this.parseNumber(row['sortorder'] ?? row['sort_order'] ?? row['thutu'] ?? row['order'], 0);

        if (!parentSku || !childSku) {
          errors.push({ row: rowIdx, error: 'Thiếu Mã Combo (ParentSKU) hoặc Mã SP con (ChildSKU)' });
          continue;
        }

        const parent = await this.productsService.findOneBySku(parentSku);
        if (!parent) {
          errors.push({ row: rowIdx, error: `Không tìm thấy SP cha/bộ với SKU: ${parentSku}` });
          continue;
        }

        const child = await this.productsService.findOneBySku(childSku);
        if (!child) {
          errors.push({ row: rowIdx, error: `Không tìm thấy SP con với SKU: ${childSku}` });
          continue;
        }

        const existing = await this.componentRepo.findOne({
          where: { parent_product: { id: parent.id }, child_product: { id: child.id } }
        });

        if (existing) {
          existing.quantity = qty;
          existing.sort_order = sortOrder;
          await this.componentRepo.save(existing);
        } else {
          const newComp = new ProductComponent();
          newComp.parent_product = parent;
          newComp.child_product = child;
          newComp.quantity = qty;
          newComp.sort_order = sortOrder;
          await this.componentRepo.save(newComp);
        }
        count++;
      } catch (e: any) {
        errors.push({ row: rowIdx, error: e.message });
      }
    }
    return { message: `Imported ${count} thành phần Combo`, count, errors };
  }

  // 5. IMPORT CUSTOMERS (CRM)
  /** Ngày dạng YYYY-MM-DD từ ô Excel (serial, Date, d/m/yyyy, yyyy-mm-dd); không hợp lệ trả về ''. */
  private parseDateOnly(val: any, date1904: boolean): string {
    if (val === undefined || val === null || val === '') return '';
    let date: string;
    if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.toISOString().split('T')[0] : '';
    if (typeof val === 'number') {
      const serial = Math.floor(val);
      if (serial < 0 || (!date1904 && (serial === 0 || serial === 60))) return '';
      const epoch = date1904 ? 24107 : serial < 60 ? 25568 : 25569;
      const d = new Date((serial - epoch) * 86_400_000);
      return Number.isFinite(d.getTime()) ? d.toISOString().split('T')[0] : '';
    }
    date = String(val).trim();
    const dmy = date.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (dmy) {
      date = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    try {
      return toBusinessDate(date);
    } catch {
      return '';
    }
  }

  /** Ô ngày để trống -> null (dùng ngày chuyển đổi chung); ô không đọc được giữ nguyên để báo lỗi dòng. */
  private parseOptionalOpeningDate(value: unknown, date1904: boolean): string | null {
    if (value == null || String(value).trim() === '') return null;
    return this.parseDateOnly(value, date1904) || String(value).trim();
  }

  // --- IMPORT CÔNG NỢ ĐẦU KỲ KHÁCH HÀNG ---
  async importCustomerOpeningBalances(buffer: Buffer, options: { actor?: string | null; groupId: number | null }) {
    if (!this.customerOpeningBalancesService) {
      throw new BadRequestException('Chức năng công nợ đầu kỳ chưa sẵn sàng');
    }
    const data = await this.readExcelSheet(buffer);
    const rows: Array<{
      row: number; customer_code: string; amount: any; as_of_date?: any; document?: any; note?: any;
      operation?: string; confirm_no_overlap?: any;
    }> = [];
    const cellErrors: Array<{ row: number; code: string; error: string }> = [];
    for (const { row: rowNumber, values, cellError } of data.rows) {
      const row = this.normalizeRow(values);
      const code = String(row['customercode'] || row['code'] || row['makh'] || row['makhachhang'] || '').trim();
      if (cellError) {
        cellErrors.push({ row: rowNumber, code, error: cellError });
        continue;
      }
      const amountRaw = row['amount'] ?? row['openingbalance'] ?? row['sodudauky'] ?? row['congnodauky'] ?? row['sotien'];
      rows.push({
        row: rowNumber,
        customer_code: code,
        amount: this.readNumber(amountRaw, 2) ?? NaN,
        as_of_date: this.parseOptionalOpeningDate(row['asofdate'] ?? row['ngaychuyendoi'] ?? row['ngay'], data.date1904),
        document: row['document'] ?? row['chungtu'] ?? null,
        note: row['note'] ?? row['ghichu'] ?? null,
        operation: String(row['operation'] ?? '').trim().toLowerCase(),
        confirm_no_overlap: row['confirmnooverlap'] ?? row['xacnhankhongtrung'] ?? null,
      });
    }
    const result = await this.customerOpeningBalancesService.importRows(rows, {
      ...options,
      batchKey: createHash('sha256').update(buffer).digest('hex'),
    });
    if (cellErrors.length) result.errors.push(...cellErrors);
    return result;
  }

  async importCustomers(buffer: Buffer) {
    const { rows } = await this.readExcelSheet(buffer);
    let count = 0;
    const errors: any[] = [];
    const warnings: any[] = [];

    const policyConfig = await this.configRepo.findOne({ where: { key: 'CUSTOMER_DUPLICATE_POLICY' } });
    const duplicatePolicy = (policyConfig?.value || 'warn').toLowerCase().trim();

    const hasEmail = rows.some(({ values }) => String(this.normalizeRow(values)['email'] ?? '').trim());
    const emails = hasEmail ? await loadCustomerEmailIndex(this.customerRepo.manager) : null;

    for (const { row: rowIdx, values: rawRow, cellError } of rows) {
      const row = this.normalizeRow(rawRow);
      try {
        if (cellError) throw new BadRequestException(cellError);
        const code = (row['code'] ?? row['ma'] ?? row['makh'] ?? row['makhachhang'] ?? '').toString().trim();
        if (!code) throw new BadRequestException('Thiếu mã (Code)');

        // Chuẩn hóa Type: LEAD hoặc CUSTOMER
        let type = CustomerType.LEAD;
        const rawType = this.removeDiacritics(String(row['type'] ?? row['loai'] ?? '').trim()).toUpperCase();
        if (/CUST|KH/.test(rawType) && !/LEAD|TIEM ?NANG/.test(rawType)) {
          type = CustomerType.CUSTOMER;
        }

        const rawPhone = (row['phone'] ?? row['sdt'] ?? row['dienthoai'] ?? '').toString().trim() || null;
        const rawEmail = (row['email'] ?? '').toString().trim() || null;
        const normalizedPhone = normalizeCustomerPhone(rawPhone);
        const phoneHash = customerPhoneHash(rawPhone);
        const normalizedEmail = normalizeCustomerEmail(rawEmail);

        // Kiểm tra duplicate phone / email với khách hàng khác (khác code)
        let dupPhone = null;
        if (phoneHash) {
          dupPhone = await this.customerRepo.createQueryBuilder('c')
            .where('c.phone_hash = :phoneHash AND c.code != :code', { phoneHash, code })
            .getOne();
          if (dupPhone && duplicatePolicy === 'block') {
            errors.push({
              row: rowIdx,
              code,
              error: `Trùng số điện thoại với khách hàng ${dupPhone.code}`
            });
            continue;
          }
        }

        const existing = await this.customerRepo.findOne({ where: { code } });
        const previousEmail = normalizeCustomerEmail(existing?.email);
        const emailChanged = !!normalizedEmail && normalizedEmail !== previousEmail;
        const dupEmail = emailChanged ? emails.duplicateCode(normalizedEmail, existing?.id) : null;
        if (dupEmail && duplicatePolicy === 'block') {
          errors.push({
            row: rowIdx,
            code,
            error: `Trùng email với khách hàng ${dupEmail}`
          });
          continue;
        }

        const customerWarnings: string[] = [];
        if (dupPhone) customerWarnings.push(`Trùng SĐT với ${dupPhone.code}`);
        if (dupEmail) customerWarnings.push(`Trùng Email với ${dupEmail}`);
        if (customerWarnings.length > 0) {
          warnings.push({
            row: rowIdx,
            code,
            warning: customerWarnings.join('; ')
          });
        }

        const customerData: Partial<Customer> = {
          code: code,
          name: (row['name'] ?? row['ten'] ?? row['tenkh'] ?? row['tenkhachhang'] ?? '').toString().trim(),
          type: rawType ? type : undefined,
          lead_status: (row['leadstatus'] ?? row['lead_status'] ?? row['trangthai'] ?? '').toString().trim() || null,
          lead_source: (row['leadsource'] ?? row['lead_source'] ?? row['nguon'] ?? '').toString().trim() || null,
          phone: normalizedPhone,
          phone_hash: phoneHash,
          email: normalizedEmail,
          address: (row['address'] ?? row['diachi'] ?? '').toString().trim() || null,
          province: (row['province'] ?? row['tinh'] ?? row['thanhpho'] ?? row['tinhthanh'] ?? '').toString().trim() || null,
          district: (row['district'] ?? row['huyen'] ?? row['quanhuyen'] ?? row['quan'] ?? '').toString().trim() || null,
          tax_code: (row['taxcode'] ?? row['tax_code'] ?? row['tax'] ?? row['mst'] ?? row['masothue'] ?? '').toString().trim() || null,
          legal_name: (row['legalname'] ?? row['legal_name'] ?? row['tenphapnhan'] ?? row['tencongty'] ?? '').toString().trim() || null,
          legal_address: (row['legaladdress'] ?? row['legal_address'] ?? row['diachiphapnhan'] ?? row['diachixuathd'] ?? '').toString().trim() || null,
          legal_representative: (row['legalrepresentative'] ?? row['legal_representative'] ?? row['nguoidaidien'] ?? '').toString().trim() || null,
          einvoice_email: (row['einvoiceemail'] ?? row['einvoice_email'] ?? row['emailhoadon'] ?? row['emailhd'] ?? '').toString().trim() || null,
          credit_limit: this.optionalNumber(row['creditlimit'] ?? row['credit_limit'] ?? row['limit'] ?? row['hanmuc'] ?? row['hanmucno']),
          facebook: (row['facebook'] ?? row['fb'] ?? '').toString().trim() || null,
          website: (row['website'] ?? row['web'] ?? '').toString().trim() || null,
        };

        let savedId = existing?.id;
        if (existing) {
          if (customerWarnings.length > 0) {
            customerData.history = [
              ...(existing.history || []),
              { date: new Date(), note: `Cảnh báo import: ${customerWarnings.join('; ')}`, user: 'Import' }
            ];
          }
          await this.customerRepo.update(existing.id, this.filledFields(customerData));
          if (emailChanged && previousEmail) await revokePortalAuth(this.customerRepo.manager, existing.id);
        } else {
          customerData.name ||= 'No Name';
          customerData.type ??= CustomerType.LEAD;
          customerData.credit_limit ??= 0;
          customerData.current_debt = 0;
          if (customerWarnings.length > 0) {
            customerData.history = [
              { date: new Date(), note: `Cảnh báo import: ${customerWarnings.join('; ')}`, user: 'Import' }
            ];
          }
          savedId = (await this.customerRepo.save(customerData)).id;
        }
        if (emailChanged) emails.record(savedId, code, previousEmail, normalizedEmail);
        count++;
      } catch (e: any) {
        errors.push({ row: rowIdx, code: rawRow['Code'] || rawRow['Mã'] || rawRow['code'], error: e.message });
      }
    }
    return { message: `Imported ${count} khách hàng`, count, errors, warnings };
  }

  // 6. IMPORT SUPPLIERS
  async importSuppliers(buffer: Buffer) {
    const supplierTypes = new Map<string, SupplierType>([
      ['MATERIAL', SupplierType.MATERIAL], ['VATTU', SupplierType.MATERIAL],
      ['NGUYENLIEU', SupplierType.MATERIAL], ['NGUYENPHULIEU', SupplierType.MATERIAL], ['NPL', SupplierType.MATERIAL], ['NGUYENVATLIEU', SupplierType.MATERIAL],
      ['PROCESSING', SupplierType.PROCESSING], ['PROCESS', SupplierType.PROCESSING], ['GIACONG', SupplierType.PROCESSING],
      ['LOGISTICS', SupplierType.LOGISTICS], ['LOGISTIC', SupplierType.LOGISTICS], ['VANCHUYEN', SupplierType.LOGISTICS],
      ['SERVICE', SupplierType.SERVICE], ['DICHVU', SupplierType.SERVICE],
      ['MIX', SupplierType.MIX], ['HONHOP', SupplierType.MIX],
      ['OTHER', SupplierType.OTHER], ['KHAC', SupplierType.OTHER],
    ]);
    const { rows } = await this.readExcelSheet(buffer);
    let count = 0;
    const errors: any[] = [];
    const warnings: any[] = [];
    const seenByCode = new Map<string, Partial<Supplier>>();

    for (const { row: rowIdx, values: rawRow, cellError } of rows) {
      const row = this.normalizeRow(rawRow);
      try {
        if (cellError) throw new BadRequestException(cellError);
        const code = (row['code'] ?? row['ma'] ?? row['mancc'] ?? row['manhacungcap'] ?? '').toString().trim();
        if (!code) throw new BadRequestException('Thiếu mã (Code)');

        const rawType = this.removeDiacritics(String(row['type'] ?? row['loai'] ?? ''))
          .toUpperCase().replace(/\s+/g, '');
        // Khớp đúng trước, sau đó nhận cụm có kèm chữ khác như "Gia công in".
        const type = supplierTypes.get(rawType)
          ?? (rawType ? [...supplierTypes].find(([name]) => rawType.includes(name))?.[1] : undefined);
        if (rawType && !type) {
          throw new BadRequestException('Loại NCC hợp lệ: Vật tư (MATERIAL), Gia công (PROCESSING), Vận chuyển (LOGISTICS), Dịch vụ (SERVICE), Hỗn hợp (MIX), Khác (OTHER)');
        }

        const importedDebt = this.optionalNumber(row['debt'] ?? row['congno'] ?? row['du_no']);
        const supplierData: Partial<Supplier> = {
          code: code,
          name: (row['name'] ?? row['ten'] ?? row['tenncc'] ?? row['tennhacungcap'] ?? '').toString().trim(),
          type,
          phone: (row['phone'] ?? row['sdt'] ?? row['dienthoai'] ?? '').toString().trim() || null,
          email: (row['email'] ?? '').toString().trim() || null,
          address: (row['address'] ?? row['diachi'] ?? '').toString().trim() || null,
          tax_code: (row['taxcode'] ?? row['tax_code'] ?? row['tax'] ?? row['mst'] ?? row['masothue'] ?? '').toString().trim() || null,
          legal_name: (row['legalname'] ?? row['legal_name'] ?? row['tenphapnhan'] ?? row['tencongty'] ?? '').toString().trim() || null,
          vat_address: (row['vataddress'] ?? row['vat_address'] ?? row['diachivat'] ?? row['diachixuathd'] ?? '').toString().trim() || null,
          note: (row['note'] ?? row['ghichu'] ?? row['ghi_chu'] ?? '').toString().trim() || null,
        };

        const existing = (await this.supplierRepo.findOne({ where: { code: supplierData.code } }))
          ?? seenByCode.get(supplierData.code);
        if (existing) {
          if (importedDebt !== undefined && Math.abs(importedDebt - Number(existing.debt ?? 0)) > 1e-6) {
            warnings.push({
              row: rowIdx,
              code,
              warning: 'Nhà cung cấp đã có, bỏ qua cột công nợ',
            });
          }
          const updateFields = this.filledFields(supplierData);
          await this.supplierRepo.update(existing.id, updateFields);
          seenByCode.set(code, { ...existing, ...updateFields });
        } else {
          supplierData.name ||= 'No Name';
          supplierData.type ??= SupplierType.MATERIAL;
          supplierData.debt = importedDebt ?? 0;
          const saved = await this.supplierRepo.save(supplierData);
          seenByCode.set(code, saved ?? { ...supplierData });
        }
        count++;
      } catch (e: any) {
        errors.push({ row: rowIdx, code: rawRow['Code'] || rawRow['Mã'] || rawRow['code'], error: e.message });
      }
    }
    return { message: `Imported ${count} nhà cung cấp`, count, errors, warnings };
  }

  // 7. IMPORT SALES ORDERS
  /**
   * P16: Đọc + kiểm tra file Excel đơn hàng — dùng chung cho xem trước (dryRun) và nhập thật,
   * để hai nhánh không lệch nhau. Không ghi DB.
   * - Lỗi theo dòng: thiếu SKU, sản phẩm ngừng kinh doanh, SL ≤ 0, ngày sai.
   * - Đơn có bất kỳ dòng lỗi nào thì KHÔNG tạo (tránh đơn thiếu hàng một phần).
   * - Cảnh báo: SKU chưa có trong danh mục; dòng lặp y hệt trong file; đơn đã có cùng khách + ngày + cùng tổng tiền.
   */
  private async analyzeSalesOrderImport(buffer: Buffer, actor: ScopeActor | null): Promise<SalesImportAnalysis> {
    const { date1904, rows } = await this.readExcelSheet(buffer);
    const groups: SalesImportGroup[] = [];
    const groupsByKey = new Map<string, SalesImportGroup[]>();
    const errors: SalesImportError[] = [];
    const warnings: SalesImportWarning[] = [];
    const rowSignatures = new Map<string, number[]>();
    const productCache = new Map<string, any>();

    const readDate = (val: any): Date | null | undefined => {
      if (val === undefined || val === null || String(val).trim() === '') return undefined;
      return this.tryParseImportDate(val, date1904);
    };
    const findProduct = async (sku: string) => {
      if (!productCache.has(sku)) {
        productCache.set(sku, (await this.productsService.findOneBySku(sku)) ?? null);
      }
      return productCache.get(sku);
    };

    for (const { row: rowIdx, values: rawRow, cellError } of rows) {
      const row = this.normalizeRow(rawRow);
      try {
        const customerCode = (row['customercode'] || row['makh'] || row['makhachhang'] || '').toString().trim();
        const sku = (row['productsku'] || row['masp'] || row['sku'] || row['masanpham'] || '').toString().trim();
        if (!customerCode) throw new BadRequestException(cellError ?? 'Thiếu mã khách hàng');

        const rawOrderDate = row['orderdate'] ?? row['ngaydat'] ?? row['ngay_dat'] ?? row['ngay'];
        const parsedOrderDate = readDate(rawOrderDate);
        const orderDate = parsedOrderDate === undefined ? new Date() : parsedOrderDate;
        const deliveryDateVal = row['deliverydate'] ?? row['ngaygiao'] ?? row['ngay_giao'] ?? row['ngayhengiao'];
        const deliveryDate = readDate(deliveryDateVal);

        const rawQty = row['quantity'] ?? row['sl'] ?? row['soluong'];
        const qty = this.readNumber(rawQty) ?? 0;
        const price = this.readNumber(row['unitprice'] ?? row['dongia'] ?? row['gia'] ?? row['price']) ?? 0;

        const receiverName = (row['receivername'] ?? row['nguoinhan'] ?? row['tennguoinhan'] ?? '').toString().trim() || null;
        const receiverPhone = (row['receiverphone'] ?? row['sdtnhan'] ?? row['dienthoainhan'] ?? '').toString().trim() || null;
        const shippingAddress = (row['shippingaddress'] || row['diachigiao'] || row['diachi_giao'] || '').toString().trim() || null;
        const discountRate = this.readNumber(row['discountrate'] ?? row['discount'] ?? row['chietkhau'] ?? row['ck']);
        const vatRate = this.readNumber(row['vatrate'] ?? row['vat'] ?? row['thuevat'] ?? row['thue']);
        const orderNotes = (row['ordernote'] || row['notes'] || row['ghichu'] || row['ghichudon'] || '').toString().trim();

        const variantColor = (row['variantcolor'] || row['color'] || row['mau'] || row['mausac'] || '').toString().trim() || null;
        const itemNote = (row['itemnote'] || row['ghichusp'] || row['customernote'] || '').toString().trim() || null;
        const vatContent = (row['vatcontent'] || row['noidungvat'] || '').toString().trim() || null;

        const dateKey = orderDate ? toBusinessDate(orderDate) : `invalid:${String(rawOrderDate)}`;
        const baseKey = JSON.stringify([customerCode, dateKey, shippingAddress, orderNotes]);
        const sameKey = groupsByKey.get(baseKey) ?? [];
        const latest = sameKey[sameKey.length - 1];
        const differs = (a: unknown, b: unknown) =>
          a != null && b != null && !Number.isNaN(a) && !Number.isNaN(b) && a !== b;
        const matches = (g: SalesImportGroup) => !(
          differs(g.receiverName, receiverName) || differs(g.receiverPhone, receiverPhone) ||
          differs(g.deliveryDate && toBusinessDate(g.deliveryDate), deliveryDate && toBusinessDate(deliveryDate)) ||
          differs(g.discountRate, discountRate) || differs(g.vatRate, vatRate)
        );
        // Ưu tiên đơn gần nhất, rồi tới đơn trước đó khớp thông tin (file ghi xen kẽ nhiều người nhận).
        const matched = [...sameKey].reverse().find(matches);
        const previous = matched ?? latest;
        const split = !!latest && !matched;
        // Người nhận mới thì không lấy SĐT của người nhận trước.
        const newReceiver = differs(previous?.receiverName, receiverName);
        // Kế thừa cả khi tách đơn. Giữ null để phân biệt ô trống với mức 0 đã nhập.
        const shared = {
          receiverName: receiverName ?? previous?.receiverName ?? null,
          receiverPhone: receiverPhone ?? (newReceiver ? null : previous?.receiverPhone) ?? null,
          deliveryDate: deliveryDate ?? previous?.deliveryDate ?? null,
          discountRate: (Number.isNaN(discountRate) ? null : discountRate) ?? previous?.discountRate ?? null,
          vatRate: (Number.isNaN(vatRate) ? null : vatRate) ?? previous?.vatRate ?? null,
        };
        let group: SalesImportGroup;
        if (!previous || split) {
          group = {
            key: split ? `${baseKey}#${rowIdx}` : baseKey,
            customerCode, orderDate, shippingAddress, notes: orderNotes, ...shared,
            items: [], validRows: [], errorRows: [],
          };
          groups.push(group);
          groupsByKey.set(baseKey, [...sameKey, group]);
        } else {
          group = Object.assign(previous, shared);
        }

        // Dòng lặp y hệt trong file (so trên giá trị đã chuẩn hoá của mọi cột dùng để tạo đơn).
        const signature = JSON.stringify([
          group.key, sku, qty, price, group.deliveryDate,
          group.receiverName, group.receiverPhone, group.discountRate, group.vatRate, variantColor, itemNote, vatContent,
        ]);
        const sameRows = rowSignatures.get(signature);
        if (sameRows) sameRows.push(rowIdx);
        else rowSignatures.set(signature, [rowIdx]);

        const rowProblems: string[] = cellError ? [cellError] : [];
        if ([price, discountRate, vatRate].some(Number.isNaN)) rowProblems.push('Đơn giá, chiết khấu hoặc VAT không đúng định dạng số');
        if (!sku || !(qty > 0)) {
          rowProblems.push(`SKU (${sku}) hoặc Số lượng (${rawQty ?? ''}) không hợp lệ`);
        }
        if (orderDate === null) rowProblems.push(`Ngày đặt "${rawOrderDate}" không hợp lệ`);
        if (deliveryDate === null) rowProblems.push(`Ngày giao "${deliveryDateVal}" không hợp lệ`);
        if (sku && rowProblems.length === 0) {
          const product = await findProduct(sku);
          // SKU chưa có trong danh mục: giữ hành vi cũ (createOrder đơn ERP tạo dòng không gắn sản phẩm) nhưng cảnh báo.
          if (!product) {
            warnings.push({ type: 'unknown_sku', rows: [rowIdx], message: `Dòng ${rowIdx}: SKU ${sku} chưa có trong danh mục — sẽ tạo dòng không gắn sản phẩm` });
          } else if (product.is_active === false) {
            // createOrder luôn chặn sản phẩm ngừng kinh doanh (assertCatalogActiveForNewDocument) ⇒ vẫn là lỗi.
            rowProblems.push(`Sản phẩm ${sku} đã ngừng kinh doanh`);
          }
        }
        if (rowProblems.length > 0) {
          errors.push({ row: rowIdx, error: `Dòng ${rowIdx}: ${rowProblems.join('; ')}` });
          group.errorRows.push(rowIdx);
          continue;
        }

        group.validRows.push(rowIdx);
        group.items.push({
          sku,
          quantity: qty,
          unit_price: price,
          price: price,
          variant_color: variantColor,
          customer_note: itemNote,
          vat_content: vatContent
        });
      } catch (e: any) {
        errors.push({ row: rowIdx, error: `Dòng ${rowIdx}: ${e?.message || 'Lỗi không xác định'}` });
      }
    }

    for (const dupRows of rowSignatures.values()) {
      if (dupRows.length > 1) {
        warnings.push({
          type: 'duplicate_row',
          rows: dupRows,
          message: `Dòng ${dupRows.join(', ')} giống hệt nhau — kiểm tra có nhập lặp không`,
        });
      }
    }

    // Khách và đơn đều dùng assigned_to_id. Scope không có actor hợp lệ không được tra cứu.
    const scope = await this.ownerScope.predicate(actor, 'customer');
    const ownerId = scope?.parameters.salesOwnerScopeActorId;
    const ownerFilter = ownerId ? { assigned_to_id: ownerId } : {};
    const orders: SalesImportOrder[] = [];
    const customerCache = new Map<string, any>();
    for (const group of groups) {
      // Đơn không còn dòng hợp lệ: lỗi đã báo theo từng dòng.
      if (group.validRows.length === 0) continue;
      if (group.errorRows.length > 0) {
        errors.push({
          key: group.key,
          rows: group.validRows,
          error: `Không tạo đơn của khách ${group.customerCode} vì cùng đơn có dòng lỗi (dòng ${group.errorRows.join(', ')})`,
        });
        continue;
      }
      try {
        if (!customerCache.has(group.customerCode)) {
          customerCache.set(group.customerCode, scope && !ownerId ? null : await this.customerRepo.findOne({
            where: { code: group.customerCode, ...ownerFilter },
          }));
        }
        const customer = customerCache.get(group.customerCode);
        if (!customer) {
          errors.push({ key: group.key, rows: group.validRows, error: scope
            ? "Không tìm thấy khách hàng hoặc bạn không phụ trách khách hàng này"
            : `Không tìm thấy khách hàng với mã: ${group.customerCode}` });
          continue;
        }
        if (customer.is_active === false) {
          errors.push({ key: group.key, rows: group.validRows, error: `Khách hàng ${group.customerCode} đã ngừng sử dụng, không thể tạo đơn mới.` });
          continue;
        }

        // Cùng công thức createOrder dùng (giá theo file cho đơn ERP) ⇒ tổng tạm tính khớp tổng khi ghi.
        const totals = calculateOrderTotals({
          items: group.items,
          discount_rate: group.discountRate ?? 0,
          vat_rate: group.vatRate ?? 0,
          shipping_fee: 0,
        });
        const orderDate = group.orderDate as Date;
        const existingOrderCodes = await this.findExistingImportDuplicates(customer.id, orderDate, totals.totalAmount, ownerFilter);
        if (existingOrderCodes.length > 0) {
          warnings.push({
            type: 'existing_order',
            rows: group.validRows,
            order_codes: existingOrderCodes,
            message: `Dòng ${group.validRows.join(', ')}: đã có đơn ${existingOrderCodes.join(', ')} cùng khách ${group.customerCode}, cùng ngày, cùng tổng tiền`,
          });
        }

        orders.push({
          key: group.key,
          rows: group.validRows,
          customer_code: group.customerCode,
          customer_name: customer.name ?? null,
          order_date: toBusinessDate(orderDate),
          line_count: group.items.length,
          total_quantity: group.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
          estimated_total: totals.totalAmount,
          existing_order_codes: existingOrderCodes,
          payload: {
            customer_id: customer.id,
            customer_name: customer.name,
            order_date: toBusinessDate(orderDate), // ngày thuần → createOrder chuẩn hoá về 00:00 VN
            delivery_date: group.deliveryDate,
            receiver_name: group.receiverName || customer.name,
            receiver_phone: group.receiverPhone || customer.phone,
            shipping_address: group.shippingAddress || customer.address,
            discount_rate: group.discountRate ?? 0,
            vat_rate: group.vatRate ?? 0,
            note: group.notes,
            items: group.items,
          },
        });
      } catch (e: any) {
        errors.push({ key: group.key, rows: group.validRows, error: e?.message || 'Lỗi không xác định' });
      }
    }

    return { totalRows: rows.length, orders, errors, warnings };
  }

  /** Ngày trống ⇒ undefined; ngày không đọc được ⇒ null (báo lỗi thay vì lặng lẽ dùng hôm nay). */
  private tryParseImportDate(val: any, date1904 = false): Date | null {
    if (val instanceof Date || typeof val === 'number') {
      const date = this.parseDateOnly(val, date1904);
      return date ? new Date(date + 'T00:00:00Z') : null;
    }
    const str = val.toString().trim();
    const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmyMatch) {
      const d = parseInt(dmyMatch[1], 10);
      const m = parseInt(dmyMatch[2], 10) - 1;
      const y = parseInt(dmyMatch[3], 10);
      const parsed = new Date(y, m, d);
      if (parsed.getFullYear() !== y || parsed.getMonth() !== m || parsed.getDate() !== d) return null;
      return parsed;
    }
    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
      const parsed = new Date(`${str}T00:00:00Z`);
      if (isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== str) return null;
      return parsed;
    }
    const parsed = new Date(str);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  /**
   * Đơn đã có cùng khách + cùng ngày (theo ngày nghiệp vụ VN) + cùng tổng tiền, chưa huỷ.
   * Chỉ là cảnh báo; nếu không truy vấn được thì bỏ qua (không chặn nhập).
   */
  private async findExistingImportDuplicates(
    customerId: number, orderDate: Date, totalAmount: number, ownerFilter: { assigned_to_id?: number },
  ): Promise<string[]> {
    const orderRepo: any = (this.salesService as any)?.orderRepo;
    if (!orderRepo || typeof orderRepo.find !== 'function') return [];
    try {
      const bounds = dayBoundsVN(toBusinessDate(orderDate));
      const found = await orderRepo.find({
        select: { id: true, order_code: true },
        where: {
          ...ownerFilter,
          customer: { id: customerId },
          order_date: Between(bounds.start, bounds.end),
          total_amount: totalAmount,
          status: Not('CANCELLED'),
        },
        take: 5,
      });
      return (found || []).map((o: any) => o.order_code).filter(Boolean);
    } catch {
      return [];
    }
  }

  /** Xem trước nhập đơn hàng (dryRun): chạy đủ phần đọc + kiểm tra, không ghi DB. */
  async previewSalesOrders(buffer: Buffer, actor: ScopeActor | null = null) {
    const analysis = await this.analyzeSalesOrderImport(buffer, actor);
    return {
      dryRun: true,
      totalRows: analysis.totalRows,
      validOrderCount: analysis.orders.length,
      errorRowCount: countImportErrorRows(analysis.errors),
      orders: analysis.orders.map(({ payload: _payload, ...order }) => order),
      errors: analysis.errors,
      warnings: analysis.warnings,
    };
  }

  async importSalesOrders(buffer: Buffer, actor: ScopeActor | null = null) {
    const analysis = await this.analyzeSalesOrderImport(buffer, actor);
    const errors: SalesImportError[] = [...analysis.errors];
    const created: Array<{ id: number | null; order_code: string | null; rows: number[] }> = [];
    let count = 0;

    for (const order of analysis.orders) {
      try {
        // Create Order via SalesService
        const newOrder = await this.salesService.createOrder(order.payload, actor);
        if (newOrder) {
          count++;
          created.push({ id: (newOrder as any).id ?? null, order_code: (newOrder as any).order_code ?? null, rows: order.rows });
        }
      } catch (e: any) {
        errors.push({ key: order.key, rows: order.rows, error: e?.message || 'Lỗi không xác định' });
      }
    }

    return {
      message: `Đã tạo thành công ${count} đơn hàng`,
      count,
      errors,
      warnings: analysis.warnings,
      created,
      totalRows: analysis.totalRows,
      errorRowCount: countImportErrorRows(errors),
    };
  }

  // 8. TEMPLATES
  async getTemplate(type: string, options?: { canViewCost?: boolean; canViewPurchaseCost?: boolean }): Promise<Buffer> {
    let headers: string[] = [];
    let sampleData: any[] = [];

    if (type === 'materials') {
      const showCost = options?.canViewPurchaseCost !== false;
      headers = ['Code', 'Name', 'Category', 'Type', 'Unit', 'PurchaseUnit', 'ConversionFactor', ...(showCost ? ['CostPerUnit', 'CostPrice'] : []), 'Qty', 'Supplier', 'MinStock'];
      sampleData = [
        {
          Code: 'VAI_COTTON_TRANG',
          Name: 'Vải Cotton Trắng Cao Cấp',
          Category: 'Vải chính',
          Type: 'Cotton 100%',
          Unit: 'm',
          PurchaseUnit: 'Cuộn',
          ConversionFactor: 100,
          ...(showCost ? { CostPerUnit: 35000, CostPrice: 35000 } : {}),
          Qty: 500,
          MinStock: 50,
          Supplier: 'Nhà cung cấp Mẫu 01'
        },
        {
          Code: 'GON_TAM_2P',
          Name: 'Gòn Tấm 2cm',
          Category: 'Gòn',
          Type: 'Gòn tấm',
          Unit: 'm',
          PurchaseUnit: 'Cuộn',
          ConversionFactor: 50,
          ...(showCost ? { CostPerUnit: 25000, CostPrice: 25000 } : {}),
          Qty: 200,
          MinStock: 20,
          Supplier: 'Nhà cung cấp Mẫu 02'
        }
      ];
    } else if (type === 'products') {
      const showCost = options?.canViewCost !== false;
      headers = ['SKU', 'Name', 'Category', 'Type', 'Unit', 'BasePrice', ...(showCost ? ['CostPrice'] : []), 'Qty', 'Color', 'Size', 'Fabric', 'CustomerDescription', 'ProcessingDescription', 'VatDescription', 'Tags', 'ImageUrl', 'MinStock'];
      sampleData = [
        {
          SKU: 'SP_MAU_A_01',
          Name: 'Sản Phẩm Mẫu A 01 (DEMO)',
          Category: 'Sản Phẩm Mẫu',
          Type: 'Finished',
          Unit: 'cai',
          BasePrice: 250000,
          ...(showCost ? { CostPrice: 150000 } : {}),
          Qty: 50,
          MinStock: 5,
          Color: 'Xanh tiêu chuẩn',
          Size: 'Tiêu chuẩn',
          Fabric: 'Vải Mẫu 01',
          CustomerDescription: 'Sản phẩm mẫu A gia công chất lượng cao, bền đẹp. (DEMO)',
          ProcessingDescription: 'Gia công tiêu chuẩn, may viền bo góc, hoàn thiện đóng gói.',
          VatDescription: 'Sản phẩm mẫu quy cách tiêu chuẩn',
          Tags: 'Sản phẩm mẫu, Tiêu chuẩn',
          ImageUrl: 'https://drive.google.com/uc?id=example_file_id'
        },
        {
          SKU: 'SP_MAU_B_02',
          Name: 'Bộ Sản Phẩm Mẫu B (DEMO)',
          Category: 'Sản Phẩm Mẫu',
          Type: 'Finished',
          Unit: 'cai',
          BasePrice: 100000,
          ...(showCost ? { CostPrice: 60000 } : {}),
          Qty: 100,
          MinStock: 0,
          Color: 'Trắng tiêu chuẩn',
          Size: 'Tiêu chuẩn',
          Fabric: 'Vải Mẫu 02',
          CustomerDescription: 'Bộ sản phẩm mẫu B hoàn thiện. (DEMO)',
          ProcessingDescription: 'Gia công đóng gói theo bộ sản phẩm.',
          VatDescription: 'Bộ sản phẩm mẫu quy cách tiêu chuẩn',
          Tags: 'Sản phẩm mẫu, Combo',
          ImageUrl: ''
        }
      ];
      sampleData.push({
        SKU: 'COMBO_MAU_01', Name: 'Bộ sản phẩm Demo 01', Category: 'Sản Phẩm Mẫu',
        Type: 'Finished', Unit: 'bộ', BasePrice: 350000, Qty: 0,
      });
    } else if (type === 'boms') {
      headers = ['ProductSKU', 'MaterialCode', 'Quantity', 'Waste', 'Note'];
      sampleData = [
        {
          ProductSKU: 'SP_MAU_A_01',
          MaterialCode: 'VAI_COTTON_TRANG',
          Quantity: 1.5,
          Waste: 2,
          Note: 'Nguyên liệu chính sản xuất mẫu'
        },
        {
          ProductSKU: 'SP_MAU_A_01',
          MaterialCode: 'GON_TAM_2P',
          Quantity: 1.0,
          Waste: 1,
          Note: 'Gòn lót sản phẩm mẫu'
        }
      ];
    } else if (type === 'combos') {
      headers = ['ParentSKU', 'ChildSKU', 'Quantity', 'SortOrder'];
      sampleData = [
        {
          ParentSKU: 'COMBO_MAU_01',
          ChildSKU: 'SP_MAU_A_01',
          Quantity: 1,
          SortOrder: 1
        },
        {
          ParentSKU: 'COMBO_MAU_01',
          ChildSKU: 'SP_MAU_B_02',
          Quantity: 1,
          SortOrder: 2
        }
      ];
    } else if (type === 'customers') {
      headers = ['Code', 'Name', 'Type', 'LeadStatus', 'LeadSource', 'Phone', 'Email', 'Address', 'Province', 'District', 'TaxCode', 'LegalName', 'LegalAddress', 'LegalRepresentative', 'EinvoiceEmail', 'CreditLimit', 'Facebook', 'Website'];
      sampleData = [
        {
          Code: 'KH001',
          Name: 'Khách Hàng Demo 01',
          Type: 'CUSTOMER',
          LeadStatus: 'WON',
          LeadSource: 'REFERRAL',
          Phone: '0900000001',
          Email: 'khachhang01@demo.local',
          Address: '123 Đường Mẫu, Phường 1',
          Province: 'TP. Hồ Chí Minh',
          District: 'Quận 1',
          TaxCode: '0000000001',
          LegalName: 'Công Ty TNHH Khách Hàng Demo 01',
          LegalAddress: '123 Đường Mẫu, Phường 1, Quận 1, TP. Hồ Chí Minh',
          LegalRepresentative: 'Đại Diện Khách Hàng 01',
          EinvoiceEmail: 'ketoan@demo.local',
          CreditLimit: 50000000,
          Facebook: '',
          Website: 'demo.local'
        },
        {
          Code: 'KH002',
          Name: 'Khách hàng Demo 02',
          Type: 'CUSTOMER',
          Phone: '0900000003',
          Email: 'demo02@example.com',
        },
        {
          Code: 'LEAD001',
          Name: 'Đại Lý Mẫu A',
          Type: 'LEAD',
          LeadStatus: 'QUALIFIED',
          LeadSource: 'DIRECT',
          Phone: '0900000002',
          Email: 'daily01@demo.local',
          Address: '45 Đường Mẫu, Phường 2',
          Province: 'Bình Dương',
          District: 'Thủ Dầu Một',
          TaxCode: '',
          LegalName: '',
          LegalAddress: '',
          LegalRepresentative: '',
          EinvoiceEmail: '',
          CreditLimit: 0,
          Facebook: '',
          Website: ''
        }
      ];
    } else if (type === 'suppliers') {
      headers = ['Code', 'Name', 'Type', 'Phone', 'Email', 'Address', 'TaxCode', 'LegalName', 'VatAddress', 'Debt', 'Note'];
      sampleData = [
        {
          Code: 'NCC001',
          Name: 'Nhà Cung Cấp Mẫu 01',
          Type: 'MATERIAL',
          Phone: '0280000001',
          Email: 'ncc01@demo.local',
          Address: 'Khu công nghiệp Mẫu, TP. Hồ Chí Minh',
          TaxCode: '0000000002',
          LegalName: 'Công Ty Cổ Phần Cung Ứng Vật Tư Mẫu',
          VatAddress: 'Khu công nghiệp Mẫu, TP. Hồ Chí Minh',
          Debt: 0,
          Note: 'Cung cấp nguyên vật liệu mẫu các loại'
        },
        {
          Code: 'NCC002',
          Name: 'Xưởng Gia Công Mẫu 02',
          Type: 'PROCESSING',
          Phone: '0900000003',
          Email: 'giacong02@demo.local',
          Address: 'Quận Bình Tân, TP. Hồ Chí Minh',
          TaxCode: '0000000003',
          LegalName: 'Hộ Kinh Doanh Xưởng Gia Công Mẫu',
          VatAddress: 'Quận Bình Tân, TP. Hồ Chí Minh',
          Debt: 0,
          Note: 'Chuyên gia công và hoàn thiện sản phẩm mẫu'
        }
      ];
    } else if (type === 'sales') {
      headers = ['CustomerCode', 'OrderDate', 'DeliveryDate', 'ProductSKU', 'Quantity', 'UnitPrice', 'VariantColor', 'ReceiverName', 'ReceiverPhone', 'ShippingAddress', 'DiscountRate', 'VatRate', 'ItemNote', 'OrderNote'];
      sampleData = [
        {
          CustomerCode: 'KH001',
          OrderDate: '2026-08-25',
          DeliveryDate: '2026-09-01',
          ProductSKU: 'SP_MAU_A_01',
          Quantity: 30,
          UnitPrice: 250000,
          VariantColor: 'Xanh tiêu chuẩn',
          ReceiverName: 'Người Nhận Demo 01',
          ReceiverPhone: '0900000001',
          ShippingAddress: 'Số 1 Đường Mẫu, Quận Mẫu, TP. Mẫu',
          DiscountRate: 5,
          VatRate: 8,
          ItemNote: 'In logo thương hiệu ở góc sản phẩm',
          OrderNote: 'Giao trong giờ hành chính'
        },
        {
          CustomerCode: 'KH001',
          OrderDate: '2026-08-25',
          DeliveryDate: '2026-09-01',
          ProductSKU: 'SP_MAU_B_02',
          Quantity: 30,
          UnitPrice: 100000,
          VariantColor: 'Trắng tiêu chuẩn',
          ReceiverName: 'Người Nhận Demo 02',
          ReceiverPhone: '0900000002',
          ShippingAddress: 'Số 2 Đường Mẫu, Quận Mẫu, TP. Mẫu',
          DiscountRate: 5,
          VatRate: 8,
          ItemNote: 'Đóng gói theo quy cách tiêu chuẩn',
          OrderNote: 'Giao trong giờ hành chính'
        }
      ];
    } else if (type === 'customer-opening-balances') {
      // AsOfDate tuỳ chọn (nếu có phải trùng ngày chuyển đổi trong Cài đặt); Amount âm = khách trả trước (ghi Credit).
      headers = ['CustomerCode', 'Amount', 'AsOfDate', 'Document', 'Note', 'Operation', 'ConfirmNoOverlap'];
      sampleData = [
        {
          CustomerCode: 'KH001',
          Amount: 15000000,
          Document: 'BB-DOICHIEU-TEST-01',
          Operation: 'CREATE',
          Note: 'Số dư chuyển từ hệ thống cũ (dữ liệu mẫu)',
          ConfirmNoOverlap: 'YES',
        },
        {
          CustomerCode: 'KH002',
          Amount: -2000000,
          Document: 'BB-DOICHIEU-TEST-02',
          Operation: 'CREATE',
          Note: 'Khách trả trước ở hệ thống cũ (dữ liệu mẫu)',
          ConfirmNoOverlap: '',
        },
      ];
    } else {
      throw new BadRequestException('Loại template không hợp lệ: ' + type);
    }

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Sheet1');
    worksheet.columns = headers.map(header => ({
      header, key: header, style: this.identifierKind(header) ? { numFmt: '@' } : {},
    }));
    for (const row of sampleData) {
      worksheet.addRow(row);
    }
    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }
}
