export function portalDesignStatus(action: 'ACCEPT' | 'REJECT') {
    return action === 'ACCEPT' ? 'CUSTOMER_APPROVED' : 'DESIGNING';
}
