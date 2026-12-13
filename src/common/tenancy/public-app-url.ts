import type { TenantConfigService } from './tenant-config.service';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from './tenant-context';

/**
 * Resolves the public base URL of the current tenant's web app.
 * The tenant's own PUBLIC_APP_URL setting wins; the process-level fallback is
 * only consulted for the default tenant so other tenants never receive links
 * pointing at another tenant's host. Returns null when nothing valid is configured.
 */
export async function resolveTenantPublicAppUrl(
  tenantConfig: Pick<TenantConfigService, 'get'> | undefined,
  defaultTenantFallback?: () => string | undefined,
): Promise<URL | null> {
  const configured = await tenantConfig?.get('PUBLIC_APP_URL');
  const base = configured || (TenantContext.current().tenantId === DEFAULT_TENANT_CONTEXT.tenantId
    ? defaultTenantFallback?.() : undefined);
  if (!base) return null;
  try {
    const url = new URL(base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}
