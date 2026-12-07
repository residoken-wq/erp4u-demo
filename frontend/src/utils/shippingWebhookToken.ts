export function shippingWebhookTokenPayload(value?: string) {
    const webhookToken = value?.trim();
    return webhookToken ? { webhookToken } : {};
}

export function shippingWebhookTokenError(value?: string) {
    const { webhookToken } = shippingWebhookTokenPayload(value);
    if (webhookToken && (webhookToken.length < 24 || webhookToken.length > 128)) {
        return 'Token callback phải dài từ 24 đến 128 ký tự sau khi bỏ khoảng trắng đầu và cuối.';
    }
    if (webhookToken && !/^[A-Za-z0-9._~-]+$/.test(webhookToken)) {
        return 'Token callback chỉ gồm chữ, số và các ký tự . _ ~ - để dán được vào URL callback.';
    }
}

export function shippingWebhookTokenStatus(configured: boolean) {
    return configured ? 'Đã cấu hình' : 'Chưa cấu hình — callback của hãng sẽ bị từ chối';
}

export function generateShippingWebhookToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
