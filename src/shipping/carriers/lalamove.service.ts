import { validateWebhookToken } from '../webhook-token';
import { saveCarrierDelivery } from '../delivery-export-status';
import { Injectable, Logger, BadRequestException, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import axios from 'axios';
import * as crypto from 'crypto';
import { SystemConfig } from '../../system/system-config.entity';
import { SalesDelivery } from '../../sales/sales-delivery.entity';
import { SalesOrder, SalesOrderStatus } from '../../sales/sales-order.entity';
import { DemoModeService, isProductionWithoutDemo } from '../../common/services/demo-mode.service';
import { TenantConfigService } from '../../common/tenancy/tenant-config.service';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../common/tenancy/tenant-context';

const SIMULATED_PICKUP_LABEL = 'Kho mẫu (mô phỏng)';
const SIMULATED_PICKUP_COORD = { lat: '10.8230989', lng: '106.6296638' };
const PICKUP_NOT_CONFIGURED_MSG =
    'Chưa cấu hình điểm lấy hàng Lalamove. Vào Cài đặt hệ thống > Vận chuyển, nhập địa chỉ và toạ độ kho.';
const DROPOFF_COORD_UNKNOWN_MSG =
    'Không xác định được toạ độ điểm giao. Ghi địa chỉ đầy đủ hơn hoặc nhập Vĩ độ và Kinh độ nhận.';
const DROPOFF_ADDRESS_MISSING_MSG =
    'Thiếu địa chỉ giao hàng. Nhập "Địa chỉ giao" của phiếu xuất kho trước khi đặt xe Lalamove.';
const RECIPIENT_PHONE_MISSING_MSG =
    'Thiếu số điện thoại người nhận. Nhập "Số điện thoại người nhận" của phiếu xuất kho trước khi đặt xe Lalamove.';
const DROPOFF_PIN_LABEL = 'Điểm giao theo toạ độ';
const SENDER_PHONE_NOT_CONFIGURED_MSG =
    'Chưa cấu hình số điện thoại người gửi Lalamove. Vào Cài đặt hệ thống > Vận chuyển, nhập số điện thoại kho.';

/** Đọc toạ độ cấu hình: rỗng/không phải số/0 coi là thiếu (undefined). */
function parseCoord(v: unknown): number | undefined {
    if (v === undefined || v === null || String(v).trim() === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n !== 0 ? n : undefined;
}

export interface LalamoveConfig {
    apiUrl: string;
    apiKey: string;
    apiSecret: string;
    market: string;
    isSandbox: boolean;
    defaultPickAddress?: string;
    defaultPickLat?: number;
    defaultPickLng?: number;
    defaultSenderName?: string;
    defaultSenderPhone?: string;
}

export interface LalamoveCoordinate {
    lat: string;
    lng: string;
}

export interface LalamoveStopInput {
    coordinates: LalamoveCoordinate;
    address: string;
}

export interface LalamoveItemInput {
    quantity?: string;
    weight?: string;
    categories?: string[];
    handlingInstructions?: string[];
}

export interface LalamoveQuotationDto {
    serviceType: string; // MOTORCYCLE, VAN_500KG, VAN_1000KG, TRUCK_1000KG, TRUCK_1500KG, TRUCK_2000KG
    stops: LalamoveStopInput[];
    language?: string; // vi_VN | en_VN
    scheduleAt?: string; // ISO 8601 UTC
    specialRequests?: string[];
    item?: LalamoveItemInput;
    isRouteOptimized?: boolean;
}

export interface LalamovePushOrderOptions {
    serviceType?: string; // Mặc định VAN_500KG hoặc lấy theo hàng hóa
    senderName?: string;
    senderPhone?: string;
    senderAddress?: string;
    senderLat?: number | string;
    senderLng?: number | string;
    recipientName?: string;
    recipientPhone?: string;
    recipientAddress?: string;
    recipientLat?: number | string;
    recipientLng?: number | string;
    remarks?: string;
    specialRequests?: string[];
    isPODEnabled?: boolean;
    scheduleAt?: string;
    priorityFee?: string | number;
}

// Danh mục loại xe phổ biến tại Việt Nam (TP.HCM & Hà Nội)
export const LALAMOVE_VIETNAM_VEHICLES = [
    {
        key: 'MOTORCYCLE',
        name: 'Xe máy',
        description: 'Bìa giáo án, mẫu vải, phụ kiện nhỏ gọn (< 30kg)',
        maxWeightKg: 30,
        dimensions: '50 x 40 x 50 cm',
        icon: ''
    },
    {
        key: 'VAN_500KG',
        name: 'Xe bán tải 500kg (Van)',
        description: 'Phù hợp 20 - 40 kiện hàng, tránh mưa ướt tuyệt đối',
        maxWeightKg: 500,
        dimensions: '160 x 120 x 100 cm',
        icon: ''
    },
    {
        key: 'VAN_1000KG',
        name: 'Xe bán tải 1 tấn (Van)',
        description: 'Phù hợp 50 - 80 kiện hàng hoặc combo sản phẩm',
        maxWeightKg: 1000,
        dimensions: '210 x 130 x 120 cm',
        icon: ''
    },
    {
        key: 'TRUCK_1000KG',
        name: 'Xe tải 1 tấn',
        description: 'Đơn hàng dự án doanh nghiệp, kiện cồng kềnh, chuyển kho',
        maxWeightKg: 1000,
        dimensions: '300 x 160 x 160 cm',
        icon: ''
    },
    {
        key: 'TRUCK_1500KG',
        name: 'Xe tải 1.5 tấn',
        description: 'Giao sỉ ra Chành xe Bến xe Miền Đông / Bến xe Miền Tây',
        maxWeightKg: 1500,
        dimensions: '340 x 170 x 170 cm',
        icon: ''
    },
    {
        key: 'TRUCK_2000KG',
        name: 'Xe tải 2 tấn',
        description: 'Đơn hàng dự án doanh nghiệp lớn',
        maxWeightKg: 2000,
        dimensions: '420 x 180 x 180 cm',
        icon: ''
    },
];

// Danh mục tọa độ trung tâm 63 Tỉnh/Thành phố Việt Nam để fallback Geocoding chính xác tuyệt đối
export const VIETNAM_PROVINCE_COORDINATES: Record<string, LalamoveCoordinate> = {
    'bà rịa - vũng tàu': { lat: '10.4114000', lng: '107.1362000' },
    'bà rịa': { lat: '10.4967000', lng: '107.1683000' },
    'vũng tàu': { lat: '10.4114000', lng: '107.1362000' },
    'an giang': { lat: '10.5215800', lng: '105.1258900' },
    'long xuyên': { lat: '10.3833000', lng: '105.4333000' },
    'châu đốc': { lat: '10.7000000', lng: '105.1167000' },
    'bắc giang': { lat: '21.2731000', lng: '106.1946000' },
    'bắc kạn': { lat: '22.1470000', lng: '105.8348000' },
    'bạc liêu': { lat: '9.2941000', lng: '105.7244000' },
    'bắc ninh': { lat: '21.1861000', lng: '106.0763000' },
    'bến tre': { lat: '10.2433000', lng: '106.3756000' },
    'bình định': { lat: '13.7830000', lng: '109.2197000' },
    'quy nhơn': { lat: '13.7830000', lng: '109.2197000' },
    'bình dương': { lat: '10.9805000', lng: '106.6519000' },
    'thủ dầu một': { lat: '10.9805000', lng: '106.6519000' },
    'dĩ an': { lat: '10.9067000', lng: '106.7719000' },
    'thuận an': { lat: '10.9167000', lng: '106.7000000' },
    'bến cát': { lat: '11.1550000', lng: '106.6050000' },
    'tân uyên': { lat: '11.0800000', lng: '106.8000000' },
    'bình phước': { lat: '11.7511000', lng: '106.9048000' },
    'đồng xoài': { lat: '11.5333000', lng: '106.8833000' },
    'bình thuận': { lat: '10.9333000', lng: '108.1000000' },
    'phan thiết': { lat: '10.9333000', lng: '108.1000000' },
    'cà mau': { lat: '9.1769000', lng: '105.1524000' },
    'cần thơ': { lat: '10.0452000', lng: '105.7469000' },
    'ninh kiều': { lat: '10.0333000', lng: '105.7833000' },
    'cao bằng': { lat: '22.6667000', lng: '106.2500000' },
    'đà nẵng': { lat: '16.0544000', lng: '108.2022000' },
    'đắk lắk': { lat: '12.6667000', lng: '108.0500000' },
    'buôn ma thuột': { lat: '12.6667000', lng: '108.0500000' },
    'đắk nông': { lat: '12.0000000', lng: '107.6833000' },
    'gia nghĩa': { lat: '12.0000000', lng: '107.6833000' },
    'điện biên': { lat: '21.3833000', lng: '103.0167000' },
    'đồng nai': { lat: '10.9574000', lng: '106.8427000' },
    'biên hòa': { lat: '10.9574000', lng: '106.8427000' },
    'long thành': { lat: '10.7900000', lng: '106.9600000' },
    'nhơn trạch': { lat: '10.6600000', lng: '106.9100000' },
    'đồng tháp': { lat: '10.4667000', lng: '105.6333000' },
    'cao lãnh': { lat: '10.4578000', lng: '105.6322000' },
    'sa đéc': { lat: '10.2978000', lng: '105.7578000' },
    'gia lai': { lat: '13.9833000', lng: '108.0000000' },
    'pleiku': { lat: '13.9833000', lng: '108.0000000' },
    'hà giang': { lat: '22.8233000', lng: '104.9833000' },
    'hà nam': { lat: '20.5833000', lng: '105.9167000' },
    'phủ lý': { lat: '20.5400000', lng: '105.9100000' },
    'hà nội': { lat: '21.0285110', lng: '105.8541670' },
    'hà tĩnh': { lat: '18.3333000', lng: '105.9000000' },
    'hải dương': { lat: '20.9333000', lng: '106.3167000' },
    'hải phòng': { lat: '20.8449000', lng: '106.6881000' },
    'hậu giang': { lat: '9.7833000', lng: '105.4667000' },
    'vị thanh': { lat: '9.7833000', lng: '105.4667000' },
    'hòa bình': { lat: '20.8167000', lng: '105.3333000' },
    'hưng yên': { lat: '20.6500000', lng: '106.0500000' },
    'khánh hòa': { lat: '12.2500000', lng: '109.1833000' },
    'nha trang': { lat: '12.2388000', lng: '109.1967000' },
    'cam ranh': { lat: '11.9214000', lng: '109.1591000' },
    'kiên giang': { lat: '10.0167000', lng: '105.0833000' },
    'rạch giá': { lat: '10.0125000', lng: '105.0809000' },
    'hà tiên': { lat: '10.3833000', lng: '104.4833000' },
    'phú quốc': { lat: '10.2289000', lng: '103.9572000' },
    'kon tum': { lat: '14.3500000', lng: '108.0000000' },
    'lai châu': { lat: '22.4000000', lng: '103.4667000' },
    'lâm đồng': { lat: '11.9404000', lng: '108.4583000' },
    'đà lạt': { lat: '11.9404000', lng: '108.4583000' },
    'bảo lộc': { lat: '11.5478000', lng: '107.8089000' },
    'lạng sơn': { lat: '21.8500000', lng: '106.7667000' },
    'lào cai': { lat: '22.4833000', lng: '103.9667000' },
    'sa pa': { lat: '22.3364000', lng: '103.8438000' },
    'long an': { lat: '10.5364000', lng: '106.4116000' },
    'tân an': { lat: '10.5364000', lng: '106.4116000' },
    'bến lức': { lat: '10.6450000', lng: '106.4900000' },
    'đức hòa': { lat: '10.8750000', lng: '106.4500000' },
    'cần giuộc': { lat: '10.6050000', lng: '106.6750000' },
    'nam định': { lat: '20.4333000', lng: '106.1667000' },
    'nghệ an': { lat: '18.6667000', lng: '105.6667000' },
    'vinh': { lat: '18.6733000', lng: '105.6811000' },
    'ninh bình': { lat: '20.2500000', lng: '105.9667000' },
    'ninh thuận': { lat: '11.5667000', lng: '108.9833000' },
    'phan rang': { lat: '11.5667000', lng: '108.9833000' },
    'phú thọ': { lat: '21.3167000', lng: '105.4000000' },
    'phú yên': { lat: '13.0833000', lng: '109.3000000' },
    'tuy hòa': { lat: '13.0883000', lng: '109.3039000' },
    'quảng bình': { lat: '17.4833000', lng: '106.6000000' },
    'đồng hới': { lat: '17.4833000', lng: '106.6000000' },
    'quảng nam': { lat: '15.5667000', lng: '108.4833000' },
    'tam kỳ': { lat: '15.5667000', lng: '108.4833000' },
    'hội an': { lat: '15.8801000', lng: '108.3380000' },
    'quảng ngãi': { lat: '15.1167000', lng: '108.8000000' },
    'quảng ninh': { lat: '20.9500000', lng: '107.0833000' },
    'hạ long': { lat: '20.9500000', lng: '107.0833000' },
    'quảng trị': { lat: '16.7500000', lng: '107.1833000' },
    'đông hà': { lat: '16.8167000', lng: '107.1000000' },
    'sóc trăng': { lat: '9.6000000', lng: '105.9667000' },
    'sơn la': { lat: '21.3167000', lng: '103.9167000' },
    'tây ninh': { lat: '11.3167000', lng: '106.1000000' },
    'thái bình': { lat: '20.4500000', lng: '106.3333000' },
    'thái nguyên': { lat: '21.5833000', lng: '105.8333000' },
    'thanh hóa': { lat: '19.8000000', lng: '105.7667000' },
    'thừa thiên huế': { lat: '16.4667000', lng: '107.6000000' },
    'huế': { lat: '16.4667000', lng: '107.6000000' },
    'tiền giang': { lat: '10.3600000', lng: '106.3600000' },
    'mỹ tho': { lat: '10.3600000', lng: '106.3600000' },
    'gò công': { lat: '10.3550000', lng: '106.6667000' },
    'hồ chí minh': { lat: '10.7768890', lng: '106.7008060' },
    'hcm': { lat: '10.7768890', lng: '106.7008060' },
    'sài gòn': { lat: '10.7768890', lng: '106.7008060' },
    'trà vinh': { lat: '9.9333000', lng: '106.3333000' },
    'tuyên quang': { lat: '21.8167000', lng: '105.2167000' },
    'vĩnh long': { lat: '10.2537000', lng: '105.9722000' },
    'vĩnh phúc': { lat: '21.3000000', lng: '105.6000000' },
    'yên bái': { lat: '21.7167000', lng: '104.8667000' },
};

/**
 * Chuẩn hóa mã loại xe phù hợp với API Lalamove tại Việt Nam (thị trường VN/SGN)
 */
export const normalizeLalamoveServiceType = (serviceType?: string): string => {
    const s = (serviceType || '').toUpperCase().trim();
    if (s === 'VAN_500KG' || s === 'VAN500') return 'VAN';
    if (s === 'VAN_1000KG' || s === 'VAN1000KG') return 'VAN1000';
    if (s === 'TRUCK_1000KG' || s === 'TRUCK1000') return 'TRUCK175';
    if (s === 'TRUCK_1500KG' || s === 'TRUCK1500') return 'TRUCK_1500';
    if (s === 'TRUCK_2000KG' || s === 'TRUCK2000') return 'TRUCK175';
    return s || 'VAN';
};

/**
 * Giữ nguyên quy tắc cũ: giá trị LALAMOVE_SANDBOX đã lưu (kể cả rỗng) được ưu tiên;
 * nếu chưa lưu thì chỉ key `pk_prod_` mới chạy môi trường thật, còn lại mặc định sandbox
 * (an toàn: không đặt cuốc thật khi chưa cấu hình rõ).
 */
function resolveLalamoveSandbox(apiKey: string, storedSandbox?: string): boolean {
    if (storedSandbox !== undefined) {
        return String(storedSandbox).toLowerCase() === 'true';
    }
    return !apiKey.startsWith('pk_prod_');
}

@Injectable()
export class LalamoveService {
    private requireProductionCredentials(config: LalamoveConfig) {
        if ((!config.apiKey || !config.apiSecret) && isProductionWithoutDemo(this.demoModeService)) {
            throw new BadRequestException('Chưa cấu hình Lalamove. Vào Cài đặt hệ thống > Vận chuyển để nhập khoá.');
        }
    }

    private readonly logger = new Logger(LalamoveService.name);

    private getExportProgress(status?: string) {
        switch (status) {
            case 'PICKED_UP':
            case 'ON_GOING': return 'DELIVERING';
            case 'COMPLETED': return 'COMPLETED';
            default: return undefined;
        }
    }


    constructor(
        @InjectRepository(SystemConfig)
        private readonly configRepo: Repository<SystemConfig>,
        @InjectRepository(SalesDelivery)
        private readonly deliveryRepo: Repository<SalesDelivery>,
        @InjectRepository(SalesOrder)
        private readonly orderRepo: Repository<SalesOrder>,
        private readonly demoModeService: DemoModeService,
        @Optional() private readonly tenantConfigService?: TenantConfigService,
    ) {
    }

    /**
     * Lấy cấu hình Lalamove (ưu tiên bảng system_configs, fallback sang .env)
     */
    async getConfig(): Promise<LalamoveConfig> {
        if (this.tenantConfigService) {
            return this.getConfigFromTenantService();
        }
        const configs = await this.configRepo.find();
        const configMap = new Map(configs.map(c => [c.key, c.value]));

        const isDefaultTenant =
            TenantContext.current().tenantId === DEFAULT_TENANT_CONTEXT.tenantId;
        const readLegacyEnv = (k: string) => (isDefaultTenant ? process.env[k] : undefined);
        const apiKey = (configMap.get('LALAMOVE_API_KEY') || readLegacyEnv('LALAMOVE_API_KEY') || '').trim();
        const apiSecret = (configMap.get('LALAMOVE_API_SECRET') || readLegacyEnv('LALAMOVE_API_SECRET') || '').trim();

        const isSandbox = resolveLalamoveSandbox(
            apiKey,
            configMap.has('LALAMOVE_SANDBOX') ? (configMap.get('LALAMOVE_SANDBOX') ?? '') : undefined,
        );

        const defaultUrl = isSandbox 
            ? 'https://rest.sandbox.lalamove.com' 
            : 'https://rest.lalamove.com';

        const rawApiUrl = configMap.get('LALAMOVE_API_URL') || readLegacyEnv('LALAMOVE_API_URL') || defaultUrl;
        const apiUrl = rawApiUrl.replace(/\/v3\/?$/, '').replace(/\/+$/, '');
        const market = configMap.get('LALAMOVE_MARKET') || readLegacyEnv('LALAMOVE_MARKET') || 'VN';

        // Điểm lấy hàng: thiếu thì để trống, KHÔNG dùng giá trị mẫu
        const defaultPickAddress = (configMap.get('LALAMOVE_DEFAULT_PICK_ADDRESS') ||
                                   readLegacyEnv('LALAMOVE_DEFAULT_PICK_ADDRESS') || '').trim();
        const defaultPickLat = parseCoord(configMap.get('LALAMOVE_DEFAULT_PICK_LAT') || readLegacyEnv('LALAMOVE_DEFAULT_PICK_LAT'));
        const defaultPickLng = parseCoord(configMap.get('LALAMOVE_DEFAULT_PICK_LNG') || readLegacyEnv('LALAMOVE_DEFAULT_PICK_LNG'));
        const defaultSenderName = (configMap.get('LALAMOVE_DEFAULT_SENDER_NAME') || readLegacyEnv('LALAMOVE_DEFAULT_SENDER_NAME') || '').trim();
        const defaultSenderPhone = (configMap.get('LALAMOVE_DEFAULT_SENDER_PHONE') || readLegacyEnv('LALAMOVE_DEFAULT_SENDER_PHONE') || '').trim();

        return {
            apiUrl,
            apiKey,
            apiSecret,
            market,
            isSandbox,
            defaultPickAddress,
            defaultPickLat,
            defaultPickLng,
            defaultSenderName,
            defaultSenderPhone,
        };
    }

    private async getConfigFromTenantService(): Promise<LalamoveConfig> {
        const cfg = await this.tenantConfigService!.getMany([
            'LALAMOVE_API_KEY',
            'LALAMOVE_API_SECRET',
            'LALAMOVE_SANDBOX',
            'LALAMOVE_ENVIRONMENT',
            'LALAMOVE_API_URL',
            'LALAMOVE_MARKET',
            'LALAMOVE_DEFAULT_PICK_ADDRESS',
            'LALAMOVE_DEFAULT_PICK_LAT',
            'LALAMOVE_DEFAULT_PICK_LNG',
            'LALAMOVE_DEFAULT_SENDER_NAME',
            'LALAMOVE_DEFAULT_SENDER_PHONE',
        ]);
        const apiKey = (cfg['LALAMOVE_API_KEY'] || '').trim();
        const apiSecret = (cfg['LALAMOVE_API_SECRET'] || '').trim();
        const isSandbox = resolveLalamoveSandbox(apiKey, cfg['LALAMOVE_SANDBOX']);
        const defaultUrl = isSandbox
            ? 'https://rest.sandbox.lalamove.com'
            : 'https://rest.lalamove.com';
        const rawApiUrl = cfg['LALAMOVE_API_URL'] || defaultUrl;
        const apiUrl = rawApiUrl.replace(/\/v3\/?$/, '').replace(/\/+$/, '');
        const market = cfg['LALAMOVE_MARKET'] || 'VN';
        const defaultPickAddress = (cfg['LALAMOVE_DEFAULT_PICK_ADDRESS'] || '').trim();
        const defaultPickLat = parseCoord(cfg['LALAMOVE_DEFAULT_PICK_LAT']);
        const defaultPickLng = parseCoord(cfg['LALAMOVE_DEFAULT_PICK_LNG']);
        const defaultSenderName = (cfg['LALAMOVE_DEFAULT_SENDER_NAME'] || '').trim();
        const defaultSenderPhone = (cfg['LALAMOVE_DEFAULT_SENDER_PHONE'] || '').trim();

        return {
            apiUrl,
            apiKey,
            apiSecret,
            market,
            isSandbox,
            defaultPickAddress,
            defaultPickLat,
            defaultPickLng,
            defaultSenderName,
            defaultSenderPhone,
        };
    }

    async getWebhookToken(): Promise<string | undefined> {
        if (this.tenantConfigService) {
            return this.tenantConfigService.get('LALAMOVE_WEBHOOK_TOKEN', { fallbackToEnv: false });
        }
        const config = await this.configRepo.findOne({ where: { key: 'LALAMOVE_WEBHOOK_TOKEN' } });
        return config?.value;
    }

    /**
     * Lưu cấu hình Lalamove vào system_configs
     */
    async saveConfig(data: {
        webhookToken?: string;
        apiKey?: string;
        apiSecret?: string;
        isSandbox?: boolean;
        apiUrl?: string;
        market?: string;
        defaultPickAddress?: string;
        defaultPickLat?: number;
        defaultPickLng?: number;
        defaultSenderName?: string;
        defaultSenderPhone?: string;
    }) {
        const webhookToken = validateWebhookToken(data.webhookToken);
        const setConfigValue = async (key: string, value: string, description: string) => {
            if (this.tenantConfigService) {
                await this.tenantConfigService.set(key, value, { description });
                return;
            }
            let item = await this.configRepo.findOne({ where: { key } });
            if (!item) {
                item = this.configRepo.create({ key, value, description });
            } else {
                item.value = value;
                if (description) item.description = description;
            }
            return this.configRepo.save(item);
        };

        if (webhookToken !== undefined) {
            await setConfigValue('LALAMOVE_WEBHOOK_TOKEN', webhookToken, 'Lalamove webhook token');
        }
        if (data.apiKey !== undefined) {
            await setConfigValue('LALAMOVE_API_KEY', data.apiKey.trim(), 'Lalamove API Key');
        }
        if (data.apiSecret !== undefined) {
            await setConfigValue('LALAMOVE_API_SECRET', data.apiSecret.trim(), 'Lalamove API Secret');
        }
        if (data.isSandbox !== undefined) {
            await setConfigValue('LALAMOVE_SANDBOX', data.isSandbox ? 'true' : 'false', 'Lalamove Môi trường Sandbox');
            const targetUrl = (data.apiUrl?.trim() || (data.isSandbox ? 'https://rest.sandbox.lalamove.com' : 'https://rest.lalamove.com'))
                .replace(/\/v3\/?$/, '').replace(/\/+$/, '');
            await setConfigValue('LALAMOVE_API_URL', targetUrl, 'Lalamove API Base URL');
        }
        if (data.apiUrl !== undefined) {
            const cleanUrl = data.apiUrl.trim().replace(/\/v3\/?$/, '').replace(/\/+$/, '');
            await setConfigValue('LALAMOVE_API_URL', cleanUrl, 'Lalamove API Base URL');
        }
        if (data.market !== undefined) {
            await setConfigValue('LALAMOVE_MARKET', data.market.trim(), 'Lalamove Thị trường (Mặc định: VN)');
        }
        if (data.defaultPickAddress !== undefined) {
            await setConfigValue('LALAMOVE_DEFAULT_PICK_ADDRESS', (data.defaultPickAddress ?? '').trim(), 'Địa chỉ kho xuất hàng mặc định Lalamove');
        }
        if (data.defaultPickLat !== undefined) {
            await setConfigValue('LALAMOVE_DEFAULT_PICK_LAT', parseCoord(data.defaultPickLat) === undefined ? '' : String(data.defaultPickLat), 'Tọa độ Vĩ độ (Latitude) kho');
        }
        if (data.defaultPickLng !== undefined) {
            await setConfigValue('LALAMOVE_DEFAULT_PICK_LNG', parseCoord(data.defaultPickLng) === undefined ? '' : String(data.defaultPickLng), 'Tọa độ Kinh độ (Longitude) kho');
        }
        if (data.defaultSenderName !== undefined) {
            await setConfigValue('LALAMOVE_DEFAULT_SENDER_NAME', (data.defaultSenderName ?? '').trim(), 'Tên người gửi / Thủ kho mặc định');
        }
        if (data.defaultSenderPhone !== undefined) {
            await setConfigValue('LALAMOVE_DEFAULT_SENDER_PHONE', (data.defaultSenderPhone ?? '').trim(), 'Số điện thoại người gửi mặc định (E.164)');
        }

        return { success: true, message: 'Đã lưu cấu hình Lalamove thành công' };
    }

    /**
     * Sinh chữ ký HMAC SHA-256 và các header theo chuẩn Lalamove v3
     */
    private createAuthHeaders(
        method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
        path: string,
        bodyStr: string,
        config: LalamoveConfig,
    ): Record<string, string> {
        const apiKey = (config.apiKey || '').trim();
        const apiSecret = (config.apiSecret || '').trim();
        const time = Date.now().toString();
        // Cấu trúc ký tự: time\r\nmethod\r\npath\r\n\r\nbody
        const rawSignature = `${time}\r\n${method}\r\n${path}\r\n\r\n${bodyStr}`;

        const signature = crypto
            .createHmac('sha256', apiSecret)
            .update(rawSignature)
            .digest('hex');

        const token = `${apiKey}:${time}:${signature}`;
        const requestId = crypto.randomUUID();

        return {
            'Authorization': `hmac ${token}`,
            'Market': config.market || 'VN',
            'Request-ID': requestId,
            'Content-Type': 'application/json',
        };
    }

    /**
     * Kiểm tra kết nối tới Lalamove API (gọi GET /v3/cities)
     */
    async testConnection(customConfig?: Partial<LalamoveConfig>) {
        const baseConfig = await this.getConfig();

        const apiKey = (customConfig?.apiKey ?? baseConfig.apiKey ?? '').trim();
        const apiSecret = (customConfig?.apiSecret ?? baseConfig.apiSecret ?? '').trim();

        // Môi trường: ưu tiên customConfig nếu truyền vào, ngược lại lấy baseConfig
        const isSandbox = customConfig?.isSandbox !== undefined 
            ? Boolean(customConfig.isSandbox) 
            : baseConfig.isSandbox;

        const defaultUrl = isSandbox 
            ? 'https://rest.sandbox.lalamove.com' 
            : 'https://rest.lalamove.com';

        const rawUrl = customConfig?.apiUrl || defaultUrl;
        const apiUrl = rawUrl.replace(/\/v3\/?$/, '').replace(/\/+$/, '');

        const config: LalamoveConfig = {
            ...baseConfig,
            ...customConfig,
            apiKey,
            apiSecret,
            isSandbox,
            apiUrl,
        };

        if (!config.apiKey || !config.apiSecret) {
            return {
                success: false,
                message: 'Chưa điền API Key hoặc API Secret của Lalamove',
            };
        }

        try {
            const path = '/v3/cities';
            const headers = this.createAuthHeaders('GET', path, '', config);
            const res = await axios.get(`${config.apiUrl}${path}`, { headers, timeout: 10000 });

            if (res.status === 200 && res.data?.data) {
                const vnCities = res.data.data.filter((c: any) => c.locode?.startsWith('VN'));
                return {
                    success: true,
                    message: `Kết nối thành công! Môi trường: ${isSandbox ? 'Thử nghiệm (Sandbox)' : 'Thực tế (Production)'}. Đã tải ${vnCities.length || res.data.data.length} khu vực hoạt động.`,
                    cities: vnCities.length ? vnCities : res.data.data,
                };
            }
            return {
                success: false,
                message: 'Phản hồi từ Lalamove không hợp lệ',
                data: res.data,
            };
        } catch (e: any) {
            this.logger.error(`Lalamove test connection failed: ${e.message}`);
            let errorMsg = e.response?.data?.message || e.response?.data?.errors?.[0]?.detail || e.message;

            // Chẩn đoán chi tiết khi gặp mã 401 Unauthorized
            if (e.response?.status === 401) {
                if (config.apiKey.startsWith('pk_prod_') && isSandbox) {
                    errorMsg = `Lỗi 401 Unauthorized: Bạn đang dùng API Key Production (bắt đầu bằng 'pk_prod_') nhưng đang chọn Môi trường 'Thử nghiệm (Sandbox)'. Vui lòng chuyển Môi trường kết nối sang 'Thực tế (Production)' rồi bấm Lưu & Thử lại.`;
                } else if (config.apiKey.startsWith('pk_test_') && !isSandbox) {
                    errorMsg = `Lỗi 401 Unauthorized: Bạn đang dùng API Key Sandbox (bắt đầu bằng 'pk_test_') nhưng đang chọn Môi trường 'Thực tế (Production)'. Vui lòng chuyển Môi trường kết nối sang 'Thử nghiệm (Sandbox)' rồi bấm Lưu & Thử lại.`;
                } else {
                    errorMsg = `Lỗi 401 Unauthorized: Lalamove từ chối xác thực. Vui lòng kiểm tra lại API Key và API Secret xem có bị sai hoặc thừa khoảng trắng không.`;
                }
            }

            return {
                success: false,
                message: `Kiểm tra kết nối thất bại: ${errorMsg}`,
                status: e.response?.status,
                detail: e.response?.data,
            };
        }
    }

    /**
     * Dịch vụ Geocoding phân giải địa chỉ thành tọa độ Lat / Lng
     * 1. Phân giải phân cấp qua OpenStreetMap Nominatim:
     *    - Thử toàn bộ địa chỉ
     *    - Thử bỏ số nhà/số ngõ/ấp (ví dụ: "384D khu phố 3" -> "phường 8, Vĩnh Long")
     *    - Thử cấp Phường/Xã + Quận/Huyện/Tỉnh
     *    - Thử cấp Tỉnh/Thành phố
     * 2. Nếu Nominatim không tìm thấy hoặc lỗi/timeout, tra cứu từ điển 63 Tỉnh/Thành phố Việt Nam (VIETNAM_PROVINCE_COORDINATES)
     * Đảm bảo các đơn hàng liên tỉnh (như Vĩnh Long, Cần Thơ, Bình Dương...) không bao giờ bị rơi vào tọa độ mặc định TP.HCM!
     */
    async geocodeAddress(address: string): Promise<LalamoveCoordinate> {
        const r = await this.geocodeAddressDetailed(address);
        return { lat: r.lat, lng: r.lng };
    }

    /**
     * Như geocodeAddress nhưng cho biết độ tin cậy:
     * - 'exact': Nominatim khớp địa chỉ đầy đủ/rút gọn còn cấp phường-huyện
     * - 'approximate': chỉ khớp cấp tỉnh (Nominatim rút gọn hoặc từ điển tỉnh)
     * - 'default': không xác định được, trả toạ độ mặc định TP.HCM (chỉ dùng khi mô phỏng)
     */
    async geocodeAddressDetailed(address: string): Promise<LalamoveCoordinate & { precision: 'exact' | 'approximate' | 'default' }> {
        if (!address || !address.trim()) {
            return { lat: '10.8230989', lng: '106.6296638', precision: 'default' }; // Default Kho TP.HCM
        }

        const clean = address.trim();
        const lower = clean.toLowerCase();

        if (!this.demoModeService.guard('Nominatim (geocode)')) {
            // Chuẩn bị danh sách query phân cấp từ chi tiết đến bao quát
            // VD: "384D khu phố 3, phường 8, Vĩnh Long"
            // 1: "384D khu phố 3, phường 8, Vĩnh Long, Việt Nam"
            // 2: "phường 8, Vĩnh Long, Việt Nam" (bỏ số nhà/ấp chi tiết)
            // 3: "phường 8, Vĩnh Long, Việt Nam"
            // 4: "Vĩnh Long, Việt Nam"
            const parts = clean.split(',').map(p => p.trim()).filter(Boolean);
            const candidateQueries: string[] = [];

            candidateQueries.push(clean + ', Việt Nam');
            if (parts.length > 1) {
                candidateQueries.push(parts.slice(1).join(', ') + ', Việt Nam');
            }
            if (parts.length > 2) {
                candidateQueries.push(parts.slice(parts.length - 2).join(', ') + ', Việt Nam');
            }
            if (parts.length > 0) {
                candidateQueries.push(parts[parts.length - 1] + ', Việt Nam');
            }

            for (let qi = 0; qi < candidateQueries.length; qi++) {
                const queryStr = candidateQueries[qi];
                const provinceOnly = parts.length > 1 && qi === candidateQueries.length - 1;
                try {
                    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(queryStr)}&format=json&limit=1`;
                    const res = await axios.get(url, {
                        headers: { 'User-Agent': 'ERP4UERP-Shipping/1.0' },
                        timeout: 4000,
                    });

                    if (res.data && res.data.length > 0) {
                        const item = res.data[0];
                        this.logger.log('Lalamove geocoding: Nominatim match');
                        return {
                            lat: String(Number(item.lat).toFixed(7)),
                            lng: String(Number(item.lon).toFixed(7)),
                            precision: provinceOnly ? 'approximate' : 'exact',
                        };
                    }
                } catch {
                    this.logger.warn('Lalamove geocoding: Nominatim query failed');
                }
            }
        }

        // Fallback: Tra cứu từ điển tọa độ 63 Tỉnh/Thành phố Việt Nam
        // Sắp xếp các từ khóa theo độ dài giảm dần để ưu tiên cụm từ chính xác nhất
        const provinceKeys = Object.keys(VIETNAM_PROVINCE_COORDINATES).sort((a, b) => b.length - a.length);
        for (const provKey of provinceKeys) {
            if (lower.includes(provKey)) {
                const coord = VIETNAM_PROVINCE_COORDINATES[provKey];
                this.logger.log('Lalamove geocoding: province fallback match');
                return { ...coord, precision: 'approximate' };
            }
        }

        // Fallback cuối cùng nếu địa chỉ không chứa tên tỉnh thành nào trong 63 tỉnh
        return { lat: '10.776889', lng: '106.700806', precision: 'default' };
    }

    /**
     * Xác định toạ độ điểm giao. Chế độ thật: không xác định được (hoặc chỉ ước lượng khi đặt xe) → lỗi.
     */
    private async resolveDropCoordinates(
        address: string,
        isRealMode: boolean,
        allowApproximate: boolean,
    ): Promise<{ lat: string; lng: string; approximate: boolean }> {
        const r = await this.geocodeAddressDetailed(address);
        if (isRealMode && (r.precision === 'default' || (r.precision === 'approximate' && !allowApproximate))) {
            throw new BadRequestException(DROPOFF_COORD_UNKNOWN_MSG);
        }
        return { lat: r.lat, lng: r.lng, approximate: r.precision !== 'exact' };
    }

    /**
     * Lấy báo giá cước (Quotation) từ Lalamove: POST /v3/quotations
     */
    async getQuotation(dto: LalamoveQuotationDto) {
        const config = await this.getConfig();
        this.requireProductionCredentials(config);

        if (this.demoModeService.guard('Lalamove (quotation)') || !config.apiKey || !config.apiSecret) {
            // Chế độ mô phỏng (Demo / Chưa có key)
            return this.generateMockQuotation(dto);
        }

        try {
            const path = '/v3/quotations';
            const normalizedServiceType = normalizeLalamoveServiceType(dto.serviceType);
            const payload = {
                data: {
                    serviceType: normalizedServiceType,
                    language: dto.language || 'vi_VN',
                    stops: dto.stops.map(s => ({
                        coordinates: {
                            lat: String(s.coordinates.lat),
                            lng: String(s.coordinates.lng),
                        },
                        address: s.address,
                    })),
                    scheduleAt: dto.scheduleAt || undefined,
                    specialRequests: dto.specialRequests?.length ? dto.specialRequests : undefined,
                    item: dto.item || undefined,
                    isRouteOptimized: dto.isRouteOptimized ?? false,
                },
            };

            const bodyStr = JSON.stringify(payload);
            const headers = this.createAuthHeaders('POST', path, bodyStr, config);

            const res = await axios.post(`${config.apiUrl}${path}`, payload, { headers, timeout: 10000 });
            return {
                success: true,
                data: res.data?.data,
            };
        } catch (e: any) {
            this.logger.error(`Lalamove quotation error: ${e.message}`);
            const errorMsg = e.response?.data?.message || e.response?.data?.errors?.[0]?.detail || e.message;
            throw new BadRequestException(`Lỗi lấy báo giá Lalamove: ${errorMsg}`);
        }
    }

    /**
     * Báo giá mô phỏng khi chưa nhập Token thật (dành cho thử nghiệm giao diện)
     */
    private generateMockQuotation(dto: LalamoveQuotationDto) {
        const mockQuotationId = `MOCK_QUO_${Date.now()}`;
        const vehicle = LALAMOVE_VIETNAM_VEHICLES.find(v => v.key === dto.serviceType) || LALAMOVE_VIETNAM_VEHICLES[1];
        
        let baseFee = 60000;
        if (dto.serviceType === 'VAN_500KG') baseFee = 160000;
        else if (dto.serviceType === 'VAN_1000KG') baseFee = 250000;
        else if (dto.serviceType === 'TRUCK_1000KG') baseFee = 320000;
        else if (dto.serviceType === 'TRUCK_1500KG') baseFee = 420000;
        else if (dto.serviceType === 'TRUCK_2000KG') baseFee = 550000;

        return {
            success: true,
            is_mock: true,
            message: 'Báo giá mô phỏng (Chưa cấu hình API Key Lalamove)',
            data: {
                quotationId: mockQuotationId,
                scheduleAt: dto.scheduleAt || new Date().toISOString(),
                expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(), // 5 phút
                serviceType: dto.serviceType,
                vehicleName: vehicle.name,
                stops: dto.stops.map((s, idx) => ({
                    stopId: `mock_stop_${idx}_${Date.now()}`,
                    coordinates: s.coordinates,
                    address: s.address,
                })),
                priceBreakdown: {
                    base: String(baseFee),
                    specialRequests: '0',
                    vat: String(Math.round(baseFee * 0.08)),
                    total: String(Math.round(baseFee * 1.08)),
                    currency: 'VND',
                },
                distance: {
                    value: '12500',
                    unit: 'm',
                },
            },
        };
    }

    /**
     * Tạo vận đơn / Đặt cuốc xe Lalamove từ Phiếu xuất kho: POST /v3/orders
     */
    async pushDeliveryToLalamove(deliveryId: number, options: LalamovePushOrderOptions) {
        const delivery = await this.deliveryRepo.findOne({
            where: { id: deliveryId },
            relations: ['sales_order', 'sales_order.items', 'items'],
        });

        if (!delivery) {
            throw new NotFoundException(`Không tìm thấy phiếu xuất kho #${deliveryId}`);
        }

        if (delivery.sales_order?.status === SalesOrderStatus.CANCELLED) {
            throw new BadRequestException('Đơn bán đã hủy, không thể tạo vận đơn hoặc thêm phí ưu tiên.');
        }

        const config = await this.getConfig();
        const isDemoGuarded = this.demoModeService.guard(
            'Lalamove',
            delivery.code || String(delivery.id),
        );
        if (!isDemoGuarded && (!config.apiKey || !config.apiSecret) && isProductionWithoutDemo(this.demoModeService)) {
            throw new BadRequestException('Chưa cấu hình Lalamove — liên hệ quản trị');
        }

        // 1. Chuẩn bị điểm lấy hàng. Chế độ thật: bắt buộc đã cấu hình, không dùng giá trị mẫu.
        const isSimulated = isDemoGuarded || !config.apiKey || !config.apiSecret;
        const pickCoord = (v: unknown, fallback?: number): number | undefined => {
            const n = Number(v);
            return v !== undefined && v !== null && v !== '' && Number.isFinite(n) && n !== 0 ? n : fallback;
        };
        const pickLatNum = pickCoord(options.senderLat, config.defaultPickLat);
        const pickLngNum = pickCoord(options.senderLng, config.defaultPickLng);
        let pickAddress = (options.senderAddress || config.defaultPickAddress || '').trim();
        const senderName = options.senderName || config.defaultSenderName || 'Kho';
        let senderPhone = options.senderPhone || config.defaultSenderPhone || '';
        if (isSimulated) {
            pickAddress = pickAddress || SIMULATED_PICKUP_LABEL;
        } else {
            if (!pickAddress || pickLatNum === undefined || pickLngNum === undefined) {
                throw new BadRequestException(PICKUP_NOT_CONFIGURED_MSG);
            }
            if (!senderPhone.trim()) {
                throw new BadRequestException(SENDER_PHONE_NOT_CONFIGURED_MSG);
            }
        }
        const pickLat = String(pickLatNum ?? SIMULATED_PICKUP_COORD.lat);
        const pickLng = String(pickLngNum ?? SIMULATED_PICKUP_COORD.lng);
        if (senderPhone && !senderPhone.startsWith('+')) {
            senderPhone = senderPhone.startsWith('0') ? `+84${senderPhone.slice(1)}` : `+84${senderPhone}`;
        }

        // 2. Chuẩn bị tọa độ điểm giao
        const rawDropAddress = (options.recipientAddress || delivery.delivery_address || '').trim();
        const hasDropCoords = !!options.recipientLat && !!options.recipientLng;
        if (!isSimulated && !rawDropAddress && !hasDropCoords) {
            throw new BadRequestException(DROPOFF_ADDRESS_MISSING_MSG);
        }
        const dropAddress = rawDropAddress || (isSimulated ? 'Địa chỉ khách hàng' : DROPOFF_PIN_LABEL);
        let dropLat = options.recipientLat ? String(options.recipientLat) : '';
        let dropLng = options.recipientLng ? String(options.recipientLng) : '';

        if (!dropLat || !dropLng) {
            const resolved = await this.resolveDropCoordinates(rawDropAddress, !isSimulated, false);
            dropLat = resolved.lat;
            dropLng = resolved.lng;
        }

        const recipientName = options.recipientName || delivery.contact_name || delivery.sales_order?.contact_person || 'Người nhận hàng';
        let recipientPhone = options.recipientPhone || delivery.contact_phone || delivery.sales_order?.phone || '';
        if (!isSimulated && !String(recipientPhone).trim()) {
            throw new BadRequestException(RECIPIENT_PHONE_MISSING_MSG);
        }
        if (!recipientPhone) recipientPhone = '+84900000000'; // chỉ mô phỏng
        if (recipientPhone && !recipientPhone.startsWith('+')) {
            recipientPhone = recipientPhone.startsWith('0') ? `+84${recipientPhone.slice(1)}` : `+84${recipientPhone}`;
        }

        const serviceType = options.serviceType || 'VAN_500KG';

        // 3. Nếu Demo Mode hoặc chưa cấu hình Key -> Tạo đơn mô phỏng
        if (isSimulated) {
            return this.createMockOrder(delivery, serviceType, pickAddress, dropAddress, senderPhone, recipientPhone);
        }

        try {
            // Bước 3.1: Gọi Quotation trước để lấy quotationId và stopId
            const quoPayload: LalamoveQuotationDto = {
                serviceType,
                stops: [
                    { coordinates: { lat: pickLat, lng: pickLng }, address: pickAddress },
                    { coordinates: { lat: dropLat, lng: dropLng }, address: dropAddress },
                ],
                language: 'vi_VN',
                scheduleAt: options.scheduleAt,
                specialRequests: options.specialRequests,
                item: {
                    quantity: String(delivery.package_count || 1),
                    weight: (delivery.weight_gram || 500) > 30000 ? 'MORE_THAN_30_KG' : 'LESS_THAN_30_KG',
                    categories: ['OFFICE_ITEM', 'OTHERS'],
                    handlingInstructions: ['KEEP_UPRIGHT', 'FRAGILE'],
                },
            };

            const quoRes = await this.getQuotation(quoPayload);
            const quotationData = quoRes.data;

            if (!quotationData || !quotationData.quotationId || !quotationData.stops) {
                throw new BadRequestException('Không nhận được thông tin báo giá từ Lalamove');
            }

            const senderStopId = quotationData.stops[0].stopId;
            const recipientStopId = quotationData.stops[1].stopId;

            // Bước 3.2: Đặt xe chính thức POST /v3/orders
            const orderPayload = {
                data: {
                    quotationId: quotationData.quotationId,
                    sender: {
                        stopId: senderStopId,
                        name: senderName,
                        phone: senderPhone,
                    },
                    recipients: [
                        {
                            stopId: recipientStopId,
                            name: recipientName,
                            phone: recipientPhone,
                            remarks: options.remarks || delivery.note || 'Giao hàng sản phẩm mẫu ERP4U',
                        },
                    ],
                    isPODEnabled: options.isPODEnabled ?? true, // Chụp ảnh và ký nhận POD
                    metadata: {
                        deliveryId: String(delivery.id),
                        deliveryCode: delivery.code,
                        orderCode: delivery.sales_order?.code || '',
                    },
                },
            };

            const orderBodyStr = JSON.stringify(orderPayload);
            const orderHeaders = this.createAuthHeaders('POST', '/v3/orders', orderBodyStr, config);

            const orderRes = await axios.post(`${config.apiUrl}/v3/orders`, orderPayload, {
                headers: orderHeaders,
                timeout: 15000,
            });

            const orderData = orderRes.data?.data;
            if (!String(orderData?.orderId ?? '').trim()) {
                throw new BadRequestException('Hãng đã nhận yêu cầu nhưng không trả mã đơn. Kiểm tra trên trang của hãng trước khi tạo lại.');
            }
            const totalCost = Number(orderData?.priceBreakdown?.total) || Number(quotationData.priceBreakdown?.total) || 0;

            // Bước 3.3: Cập nhật phiếu xuất kho
            delivery.shipping_carrier = 'LALAMOVE';
            delivery.shipping_provider = 'LALAMOVE';
            delivery.tracking_code = String(orderData.orderId);
            delivery.shipping_cost = totalCost;
            delivery.shipping_status_text = 'ASSIGNING_DRIVER';
            delivery.shipping_metadata = {
                ...(delivery.shipping_metadata || {}),
                lalamove: {
                    orderId: orderData.orderId,
                    quotationId: quotationData.quotationId,
                    serviceType,
                    status: orderData.status || 'ASSIGNING_DRIVER',
                    shareLink: orderData.shareLink,
                    driverId: orderData.driverId,
                    priceBreakdown: orderData.priceBreakdown,
                    distance: orderData.distance,
                    stops: orderData.stops,
                    pushedAt: new Date().toISOString(),
                },
            };

            await saveCarrierDelivery(this.deliveryRepo, delivery, this.logger, this.getExportProgress(orderData.status));

            return {
                success: true,
                is_mock: false,
                tracking_code: orderData.orderId,
                share_link: orderData.shareLink,
                status: orderData.status,
                cost: totalCost,
                message: `Đã tạo cuốc xe Lalamove thành công! Mã đơn: ${orderData.orderId}`,
            };
        } catch (e: any) {
            if (e instanceof BadRequestException) throw e;
            this.logger.error(`Lalamove push order failed: ${e.message}`);
            const errorMsg = e.response?.data?.message || e.response?.data?.errors?.[0]?.detail || e.message;
            throw new BadRequestException(`Lỗi tạo cuốc xe Lalamove: ${errorMsg}`);
        }
    }

    /**
     * Tạo đơn mô phỏng khi chưa nhập Key thật
     */
    private async createMockOrder(
        delivery: SalesDelivery,
        serviceType: string,
        pickAddress: string,
        dropAddress: string,
        senderPhone: string,
        recipientPhone: string,
    ) {
        const mockOrderId = `LLM_${Date.now()}`;
        const mockShareLink = `https://share.sandbox.lalamove.com/?VN_MOCK_${Date.now()}&lang=vi_VN`;
        const vehicle = LALAMOVE_VIETNAM_VEHICLES.find(v => v.key === serviceType) || LALAMOVE_VIETNAM_VEHICLES[1];
        
        const cost = serviceType === 'MOTORCYCLE' ? 45000 : (serviceType === 'VAN_500KG' ? 180000 : 350000);

        delivery.shipping_carrier = 'LALAMOVE';
        delivery.shipping_provider = 'LALAMOVE';
        delivery.tracking_code = mockOrderId;
        delivery.shipping_cost = cost;
        delivery.shipping_status_text = 'ASSIGNING_DRIVER';
        delivery.shipping_metadata = {
            ...(delivery.shipping_metadata || {}),
            lalamove: {
                is_mock: true,
                orderId: mockOrderId,
                serviceType,
                vehicleName: vehicle.name,
                status: 'ASSIGNING_DRIVER',
                shareLink: mockShareLink,
                driverId: null,
                priceBreakdown: { total: String(cost), currency: 'VND' },
                stops: [
                    { address: pickAddress, phone: senderPhone },
                    { address: dropAddress, phone: recipientPhone },
                ],
                pushedAt: new Date().toISOString(),
            },
        };

        await saveCarrierDelivery(this.deliveryRepo, delivery, this.logger);

        return {
            success: true,
            is_mock: true,
            tracking_code: mockOrderId,
            share_link: mockShareLink,
            status: 'ASSIGNING_DRIVER',
            cost,
            message: `[Mô phỏng] Đã tạo cuốc xe Lalamove Demo: ${mockOrderId}`,
        };
    }

    /**
     * Xem thông tin đơn hàng & Trạng thái: GET /v3/orders/{orderId}
     */
    private async getDeliveryTrackingCode(deliveryId: number) {
        const delivery = await this.deliveryRepo.findOne({
            where: { id: deliveryId },
            relations: ['sales_order'],
        });
        if (!delivery) throw new NotFoundException('Không tìm thấy phiếu xuất kho.');
        if (delivery.sales_order?.status === SalesOrderStatus.CANCELLED) {
            throw new BadRequestException('Đơn bán đã hủy.');
        }
        if (!delivery.tracking_code) throw new NotFoundException('Không tìm thấy mã đơn Lalamove.');
        return delivery.tracking_code;
    }

    async getDeliveryOrderDetails(deliveryId: number, orderId: string) {
        const trackingCode = await this.getDeliveryTrackingCode(deliveryId);
        if (trackingCode !== orderId) throw new NotFoundException('Không tìm thấy mã đơn Lalamove.');
        return this.getOrderDetails(orderId);
    }

    async getDeliveryDriverDetails(deliveryId: number, driverId: string) {
        const trackingCode = await this.getDeliveryTrackingCode(deliveryId);
        return this.getDriverDetails(trackingCode, driverId);
    }

    async getOrderDetails(orderId: string) {
        const config = await this.getConfig();
        this.requireProductionCredentials(config);
        if (orderId.startsWith('LLM_')) {
            if (isProductionWithoutDemo(this.demoModeService)) {
                throw new BadRequestException('Không thể tra cứu mã cuốc xe mô phỏng trên Lalamove.');
            }
            return {
                orderId,
                status: 'ON_GOING',
                shareLink: `https://share.sandbox.lalamove.com/?VN_${orderId}`,
                is_mock: true,
            };
        }
        if (!config.apiKey || !config.apiSecret) {
            throw new BadRequestException('Chưa cấu hình Lalamove (API key/secret) nên không thể lấy chi tiết đơn.');
        }

        try {
            const path = `/v3/orders/${orderId}`;
            const headers = this.createAuthHeaders('GET', path, '', config);
            const res = await axios.get(`${config.apiUrl}${path}`, { headers, timeout: 10000 });
            return res.data?.data;
        } catch (e: any) {
            this.logger.error(`Get Lalamove order details failed: ${e.message}`);
            throw new BadRequestException(`Không thể lấy chi tiết đơn Lalamove: ${e.response?.data?.message || e.message}`);
        }
    }

    /**
     * Lấy thông tin tài xế & Tọa độ GPS thời gian thực: GET /v3/orders/{orderId}/drivers/{driverId}
     */
    async getDriverDetails(orderId: string, driverId: string) {
        const config = await this.getConfig();
        this.requireProductionCredentials(config);
        if (orderId.startsWith('LLM_') && isProductionWithoutDemo(this.demoModeService)) {
            throw new BadRequestException('Không thể tra cứu tài xế cho mã cuốc xe mô phỏng.');
        }
        if ((!config.apiKey || !config.apiSecret) && !orderId.startsWith('LLM_')) {
            throw new BadRequestException('Chưa cấu hình Lalamove (API key/secret) nên không thể lấy chi tiết đơn.');
        }
        if (!config.apiKey || !config.apiSecret || orderId.startsWith('LLM_')) {
            return {
                driverId: driverId || 'DRV_DEMO',
                name: 'Nguyễn Văn Tài (Tài xế Demo)',
                phone: '+84909123456',
                plateNumber: '51D-987.65',
                photo: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100',
                coordinates: {
                    lat: '10.8231',
                    lng: '106.6297',
                    updatedAt: new Date().toISOString(),
                },
                is_mock: true,
            };
        }

        try {
            const path = `/v3/orders/${orderId}/drivers/${driverId}`;
            const headers = this.createAuthHeaders('GET', path, '', config);
            const res = await axios.get(`${config.apiUrl}${path}`, { headers, timeout: 10000 });
            return res.data?.data;
        } catch (e: any) {
            this.logger.error(`Get Lalamove driver details failed: ${e.message}`);
            throw new BadRequestException(`Không thể lấy thông tin tài xế: ${e.response?.data?.message || e.message}`);
        }
    }

    /**
     * Thêm tiền tip / Phí ưu tiên: POST /v3/orders/{orderId}/priority-fee
     */
    async addPriorityFee(deliveryId: number, priorityFee: number) {
        const delivery = await this.deliveryRepo.findOne({ where: { id: deliveryId }, relations: ['sales_order'] });
        if (!delivery || !delivery.tracking_code) {
            throw new NotFoundException('Phiếu xuất kho chưa có mã đơn Lalamove');
        }

        if (delivery.sales_order?.status === SalesOrderStatus.CANCELLED) {
            throw new BadRequestException('Đơn bán đã hủy, không thể tạo vận đơn hoặc thêm phí ưu tiên.');
        }

        const config = await this.getConfig();
        const orderId = delivery.tracking_code;

        const isDemoGuarded = this.demoModeService.guard('Lalamove (priority-fee)', orderId);
        if (!isDemoGuarded && (!config.apiKey || !config.apiSecret) && isProductionWithoutDemo(this.demoModeService)) {
            throw new BadRequestException('Chưa cấu hình Lalamove — liên hệ quản trị');
        }
        if (orderId.startsWith('LLM_') && isProductionWithoutDemo(this.demoModeService)) {
            throw new BadRequestException('Không thể thêm phí ưu tiên cho mã cuốc xe mô phỏng.');
        }
        if (isDemoGuarded || !config.apiKey || !config.apiSecret || orderId.startsWith('LLM_')) {
            return { success: true, message: `[Demo] Đã thêm ${priorityFee.toLocaleString()}đ phí ưu tiên cho tài xế.` };
        }

        try {
            const path = `/v3/orders/${orderId}/priority-fee`;
            const payload = { data: { priorityFee: String(priorityFee) } };
            const bodyStr = JSON.stringify(payload);
            const headers = this.createAuthHeaders('POST', path, bodyStr, config);

            const res = await axios.post(`${config.apiUrl}${path}`, payload, { headers, timeout: 10000 });
            return {
                success: true,
                message: `Đã cộng thêm ${priorityFee.toLocaleString()}đ cước ưu tiên thành công!`,
                data: res.data?.data,
            };
        } catch (e: any) {
            const err = e.response?.data?.message || e.message;
            throw new BadRequestException(`Không thể thêm phí ưu tiên: ${err}`);
        }
    }

    /**
     * Hủy cuốc xe Lalamove: DELETE /v3/orders/{orderId}
     */
    async cancelOrder(deliveryId: number) {
        const delivery = await this.deliveryRepo.findOne({ where: { id: deliveryId } });
        if (!delivery || !delivery.tracking_code) {
            throw new NotFoundException('Không tìm thấy mã đơn Lalamove để hủy');
        }

        const config = await this.getConfig();
        const orderId = delivery.tracking_code;

        const isDemoGuarded = this.demoModeService.guard('Lalamove (cancel)', orderId);
        const localOnly = orderId.startsWith('LLM_');
        if (!localOnly && !isDemoGuarded && (!config.apiKey || !config.apiSecret) && isProductionWithoutDemo(this.demoModeService)) {
            throw new BadRequestException('Chưa cấu hình Lalamove — liên hệ quản trị');
        }
        if (isDemoGuarded || !config.apiKey || !config.apiSecret || localOnly) {
            delivery.shipping_status_text = 'CANCELED';
            if (delivery.shipping_metadata?.lalamove) {
                delivery.shipping_metadata.lalamove.status = 'CANCELED';
            }
            await saveCarrierDelivery(this.deliveryRepo, delivery, this.logger);
            if (localOnly && isProductionWithoutDemo(this.demoModeService)) {
                return { success: true, message: 'Đã hủy cuốc xe mô phỏng tại chỗ, không gửi yêu cầu tới Lalamove.' };
            }
            return { success: true, message: 'Đã hủy cuốc xe Lalamove thành công (Chế độ Demo)' };
        }

        try {
            const path = `/v3/orders/${orderId}`;
            const headers = this.createAuthHeaders('DELETE', path, '', config);
            await axios.delete(`${config.apiUrl}${path}`, { headers, timeout: 10000 });

            delivery.shipping_status_text = 'CANCELED';
            if (delivery.shipping_metadata?.lalamove) {
                delivery.shipping_metadata.lalamove.status = 'CANCELED';
            }
            await saveCarrierDelivery(this.deliveryRepo, delivery, this.logger);

            return { success: true, message: 'Đã hủy cuốc xe Lalamove thành công' };
        } catch (e: any) {
            const err = e.response?.data?.message || e.message;
            throw new BadRequestException(`Lỗi khi hủy đơn Lalamove: ${err}`);
        }
    }

    /**
     * Tra cứu cước phí vận chuyển Lalamove nhanh chóng từ địa chỉ giao hàng
     */
    async estimateFee(options: {
        dropoffAddress: string;
        dropoffLat?: number | string;
        dropoffLng?: number | string;
        pickupAddress?: string;
        pickupLat?: number | string;
        pickupLng?: number | string;
        serviceType?: string;
        weight?: number; // gram
        packageCount?: number;
        length?: number;
        width?: number;
        height?: number;
        specialRequests?: string[];
    }) {
        if (!options.dropoffAddress || !options.dropoffAddress.trim()) {
            throw new BadRequestException('Vui lòng cung cấp địa chỉ giao hàng để tra cước Lalamove');
        }

        const config = await this.getConfig();

        this.requireProductionCredentials(config);
        // 1. Điểm lấy hàng. Chế độ thật: bắt buộc đã cấu hình; mô phỏng: nhãn trung tính.
        const isRealMode = !this.demoModeService.guard('Lalamove (estimate-fee)') && !!config.apiKey && !!config.apiSecret;
        const numOrUndef = (v: unknown): number | undefined => {
            const n = Number(v);
            return v !== undefined && v !== null && v !== '' && Number.isFinite(n) && n !== 0 ? n : undefined;
        };
        const pickLatNum = numOrUndef(options.pickupLat) ?? config.defaultPickLat;
        const pickLngNum = numOrUndef(options.pickupLng) ?? config.defaultPickLng;
        let pickAddress = (options.pickupAddress || config.defaultPickAddress || '').trim();
        if (isRealMode) {
            if (!pickAddress || pickLatNum === undefined || pickLngNum === undefined) {
                throw new BadRequestException(PICKUP_NOT_CONFIGURED_MSG);
            }
        } else {
            pickAddress = pickAddress || SIMULATED_PICKUP_LABEL;
        }
        const pickLat = String(pickLatNum ?? SIMULATED_PICKUP_COORD.lat);
        const pickLng = String(pickLngNum ?? SIMULATED_PICKUP_COORD.lng);

        // 2. Tọa độ điểm giao hàng
        let dropLat = options.dropoffLat ? String(options.dropoffLat) : '';
        let dropLng = options.dropoffLng ? String(options.dropoffLng) : '';
        let approximate = false;

        if (!dropLat || !dropLng) {
            const resolved = await this.resolveDropCoordinates(options.dropoffAddress, isRealMode, true);
            dropLat = resolved.lat;
            dropLng = resolved.lng;
            approximate = resolved.approximate;
        }

        const serviceType = options.serviceType || 'VAN_500KG';
        const vehicle = LALAMOVE_VIETNAM_VEHICLES.find(v => v.key === serviceType) || LALAMOVE_VIETNAM_VEHICLES[1];

        const quoDto: LalamoveQuotationDto = {
            serviceType,
            language: 'vi_VN',
            stops: [
                { coordinates: { lat: pickLat, lng: pickLng }, address: pickAddress },
                { coordinates: { lat: dropLat, lng: dropLng }, address: options.dropoffAddress.trim() },
            ],
            specialRequests: options.specialRequests,
            item: {
                quantity: String(options.packageCount || 1),
                weight: (Number(options.weight) || 500) > 30000 ? 'MORE_THAN_30_KG' : 'LESS_THAN_30_KG',
                categories: ['OFFICE_ITEM', 'OTHERS'],
            },
        };

        const quoRes = await this.getQuotation(quoDto);
        const quotationData = quoRes.data;

        const totalCost = Number(quotationData?.priceBreakdown?.total) || 0;
        const distanceMeters = Number(quotationData?.distance?.value) || 0;
        const distanceKm = (distanceMeters / 1000).toFixed(1);

        return {
            success: true,
            is_mock: (quoRes as any).is_mock || false,
            serviceType,
            vehicleName: vehicle.name,
            vehicleIcon: vehicle.icon,
            estimatedFee: totalCost,
            distanceKm,
            priceBreakdown: quotationData?.priceBreakdown,
            quotationId: quotationData?.quotationId,
            expiresAt: quotationData?.expiresAt,
            stops: quotationData?.stops,
            dropCoordinates: { lat: dropLat, lng: dropLng },
            ...(approximate ? { approximate: true } : {}),
        };
    }

    /**
     * Đồng bộ trạng thái và cập nhật cước phí chính xác từ Lalamove vào phiếu xuất kho
     */
    async syncDeliveryStatus(deliveryId: number) {
        const delivery = await this.deliveryRepo.findOne({
            where: { id: deliveryId },
            relations: ['sales_order'],
        });

        if (!delivery) {
            throw new NotFoundException(`Không tìm thấy phiếu xuất kho #${deliveryId}`);
        }

        if (!delivery.tracking_code) {
            return {
                success: false,
                message: 'Phiếu xuất kho này chưa có mã vận đơn Lalamove để đồng bộ',
            };
        }

        const orderId = delivery.tracking_code;
        const config = await this.getConfig();

        this.requireProductionCredentials(config);
        if (orderId.startsWith('LLM_') && isProductionWithoutDemo(this.demoModeService)) {
            throw new BadRequestException('Không thể đồng bộ mã cuốc xe mô phỏng trên Lalamove.');
        }

        // 1. Đơn demo mô phỏng
        if (!config.apiKey || !config.apiSecret || orderId.startsWith('LLM_')) {
            if (delivery.shipping_status_text === 'ASSIGNING_DRIVER' && delivery.sales_order?.status !== SalesOrderStatus.CANCELLED) {
                delivery.shipping_status_text = 'COMPLETED';
            }
            if (!delivery.shipping_cost || Number(delivery.shipping_cost) === 0) {
                delivery.shipping_cost = 180000;
            }
            const mockReportedStatus = delivery.sales_order?.status === SalesOrderStatus.CANCELLED
                ? undefined
                : this.getExportProgress(delivery.shipping_status_text);
            await saveCarrierDelivery(this.deliveryRepo, delivery, this.logger, mockReportedStatus);
            return {
                success: true,
                is_mock: true,
                message: `[Mô phỏng] Đã đồng bộ đơn Lalamove #${orderId}. Cước phí: ${Number(delivery.shipping_cost).toLocaleString()}đ, Trạng thái: ${delivery.shipping_status_text}`,
                status: delivery.shipping_status_text,
                cost: delivery.shipping_cost,
                delivery,
            };
        }

        // 2. Đơn Lalamove thật
        try {
            const orderData = await this.getOrderDetails(orderId);
            if (!orderData) {
                return {
                    success: false,
                    message: `Không tìm thấy thông tin đơn hàng ${orderId} từ Lalamove`,
                    status: delivery.shipping_status_text,
                };
            }

            const metadata = delivery.shipping_metadata?.lalamove || {};

            if (orderData.status) {
                delivery.shipping_status_text = orderData.status;
                metadata.status = orderData.status;
            }

            if (orderData.driverId) {
                metadata.driverId = orderData.driverId;
            }

            if (orderData.shareLink) {
                metadata.shareLink = orderData.shareLink;
            }

            // Trích xuất bằng chứng nghiệm thu POD nếu có
            const podInfo = orderData.stops?.find((s: any) => s.POD?.image);
            if (podInfo && podInfo.POD) {
                metadata.pod = {
                    status: podInfo.POD.status,
                    image: podInfo.POD.image,
                    deliveredAt: podInfo.POD.deliveredAt,
                };
            }

            // Đồng bộ cước phí thực tế từ Lalamove
            const actualCost = Number(orderData.priceBreakdown?.total) || Number(orderData.totalFee);
            if (actualCost && actualCost > 0) {
                delivery.shipping_cost = actualCost;
                metadata.actual_cost = actualCost;
            }

            // CẬP NHẬT CƯỚC PHÍ CHÍNH XÁC TỪ LALAMOVE
            if (orderData.priceBreakdown?.total) {
                const finalCost = Number(orderData.priceBreakdown.total);
                if (!isNaN(finalCost) && finalCost > 0) {
                    delivery.shipping_cost = finalCost;
                    metadata.priceBreakdown = orderData.priceBreakdown;
                }
            }

            metadata.syncedAt = new Date().toISOString();
            delivery.shipping_metadata = {
                ...(delivery.shipping_metadata || {}),
                lalamove: metadata,
            };

            const reportedStatus = delivery.sales_order?.status === SalesOrderStatus.CANCELLED
                ? undefined
                : this.getExportProgress(delivery.shipping_status_text);
            await saveCarrierDelivery(this.deliveryRepo, delivery, this.logger, reportedStatus);

            return {
                success: true,
                message: `Đã đồng bộ đơn Lalamove #${orderId}: Trạng thái [${orderData.status}], Cước phí chính xác: ${Number(delivery.shipping_cost).toLocaleString()}đ`,
                status: orderData.status,
                cost: delivery.shipping_cost,
                delivery,
            };
        } catch (e: any) {
            this.logger.error(`Sync Lalamove delivery #${deliveryId} failed: ${e.message}`);
            const errorMsg = e.response?.data?.message || e.message;
            return {
                success: false,
                message: `Chưa thể đồng bộ Lalamove: ${errorMsg}`,
                status: delivery.shipping_status_text,
            };
        }
    }

    /**
     * Xử lý Webhook nhận callback sự kiện từ Lalamove
     */
    async handleWebhook(body: any) {
        const orderData = body?.data?.order || body?.data;
        const event = body?.eventType || body?.event || body?.data?.event;
        const orderRef = orderData?.orderId;
        const status = orderData?.status;
        this.logger.log(`Lalamove webhook: ${JSON.stringify({
            event: typeof event === 'string' ? event : 'unknown',
            status: typeof status === 'string' ? status : 'unknown',
            orderId: typeof orderRef === 'string' || typeof orderRef === 'number' ? orderRef : 'unknown',
        })}`);

        if (!orderData || !orderData.orderId) {
            return { success: true, message: 'Ignored: No orderId found' };
        }

        const orderId = String(orderData.orderId);
        const delivery = await this.deliveryRepo.findOne({
            where: { tracking_code: orderId },
            relations: ['sales_order'],
        });

        if (!delivery) {
            this.logger.warn(`Lalamove webhook: delivery with tracking_code ${orderId} not found`);
            return { success: true, message: 'Delivery not found in ERP' };
        }

        const metadata = delivery.shipping_metadata?.lalamove || {};

        if (orderData.status) {
            delivery.shipping_status_text = orderData.status;
            metadata.status = orderData.status;
        }

        if (orderData.driverId) {
            metadata.driverId = orderData.driverId;
        }

        // Cập nhật chi phí vận chuyển chính xác từ Lalamove nếu có trong orderData
        let finalFee = Number(orderData.priceBreakdown?.total);
        if (!isNaN(finalFee) && finalFee > 0) {
            delivery.shipping_cost = finalFee;
            metadata.priceBreakdown = orderData.priceBreakdown;
        }

        // Nếu có bằng chứng giao hàng POD
        const podInfo = orderData.stops?.find((s: any) => s.POD?.image);
        if (podInfo && podInfo.POD) {
            metadata.pod = {
                status: podInfo.POD.status,
                image: podInfo.POD.image,
                deliveredAt: podInfo.POD.deliveredAt,
            };
        }

        // Tự động chuyển trạng thái phiếu xuất kho
        if (orderData.status === 'COMPLETED') {
            // Nếu chưa có cước phí đầy đủ từ webhook, chủ động truy vấn getOrderDetails để chốt cước chính xác
            if ((!finalFee || finalFee <= 0) && !this.demoModeService.guard('Lalamove (webhook lookup)', orderId)) {
                try {
                    const fullOrder = await this.getOrderDetails(orderId);
                    const fetchedFee = Number(fullOrder?.priceBreakdown?.total);
                    if (!isNaN(fetchedFee) && fetchedFee > 0) {
                        delivery.shipping_cost = fetchedFee;
                        metadata.priceBreakdown = fullOrder.priceBreakdown;
                    }
                    if (fullOrder?.stops) {
                        const pod = fullOrder.stops.find((s: any) => s.POD?.image);
                        if (pod && pod.POD) {
                            metadata.pod = {
                                status: pod.POD.status,
                                image: pod.POD.image,
                                deliveredAt: pod.POD.deliveredAt,
                            };
                        }
                    }
                } catch (e: any) {
                    this.logger.warn(`Could not fetch full order details in webhook for ${orderId}: ${e.message}`);
                }
            }
        }

        metadata.lastWebhookAt = new Date().toISOString();
        delivery.shipping_metadata = {
            ...(delivery.shipping_metadata || {}),
            lalamove: metadata,
        };

        await saveCarrierDelivery(this.deliveryRepo, delivery, this.logger, this.getExportProgress(delivery.shipping_status_text));

        return {
            success: true,
            event,
            orderId,
            deliveryId: delivery.id,
            status: delivery.shipping_status_text,
            cost: delivery.shipping_cost,
        };
    }
}
