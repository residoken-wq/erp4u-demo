interface VariantFields {
    base_sku: string;
    variant_sku_suffix?: string;
    variant_name_suffix?: string;
    front_color?: string;
    back_color?: string;
    size?: string;
}

function clean(value?: string) {
    return value?.trim().replace(/\s+/g, ' ') ?? '';
}

export function buildVariantNaming(baseName: string, fields: VariantFields) {
    const colors = [fields.front_color, fields.back_color].map(clean).filter(Boolean);
    const size = clean(fields.size);
    const suffix = clean(fields.variant_name_suffix) ||
        [colors.join('/'), size && 'Size ' + size].filter(Boolean).join(', ');

    return {
        newSku: [fields.base_sku, fields.variant_sku_suffix].map(clean).filter(Boolean).join('_'),
        newName: [clean(baseName), suffix].filter(Boolean).join(' '),
    };
}
