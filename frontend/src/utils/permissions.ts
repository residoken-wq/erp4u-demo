/**
 * Utility functions for frontend permission checks.
 * In accordance with RBAC enforcement, permissions are strictly checked
 * against user.permissions without username or role bypass.
 */

export type PermissionAction =
    | 'view'
    | 'create'
    | 'update'
    | 'delete'
    | 'view_cost_price'
    | 'canView'
    | 'canCreate'
    | 'canUpdate'
    | 'canDelete'
    | 'canViewCost';

export interface UserPermission {
    module_code: string;
    can_view?: boolean | number;
    can_create?: boolean | number;
    can_update?: boolean | number;
    can_delete?: boolean | number;
    view_cost_price?: boolean | number;
    [key: string]: any;
}

export interface UserWithPermissions {
    id?: number;
    username?: string;
    permissions?: UserPermission[];
    [key: string]: any;
}

/**
 * Checks if a user has a specific permission on a module.
 *
 * @param user - User object containing permissions array
 * @param module - Module code (e.g. 'SYSTEM', 'SALES', 'PRODUCT', 'USERS')
 * @param action - Action name ('view', 'create', 'update', 'delete', 'view_cost_price')
 * @returns boolean
 */
export function hasPermission(
    user: UserWithPermissions | null | undefined,
    module: string,
    action: PermissionAction | string = 'view'
): boolean {
    if (!user || !Array.isArray(user.permissions)) {
        return false;
    }

    const perm = user.permissions.find((p) => p && p.module_code === module);
    if (!perm) {
        return false;
    }

    switch (action) {
        case 'view':
        case 'can_view':
        case 'canView':
            return perm.can_view === true || perm.can_view === 1;
        case 'create':
        case 'can_create':
        case 'canCreate':
            return perm.can_create === true || perm.can_create === 1;
        case 'update':
        case 'can_update':
        case 'canUpdate':
            return perm.can_update === true || perm.can_update === 1;
        case 'delete':
        case 'can_delete':
        case 'canDelete':
            return perm.can_delete === true || perm.can_delete === 1;
        case 'view_cost_price':
        case 'viewCost':
        case 'canViewCost':
            return perm.view_cost_price === true || perm.view_cost_price === 1;
        default:
            return Boolean(perm[action]);
    }
}

/**
 * Check if user has System Admin privileges.
 * By convention, System Admin corresponds to module 'SYSTEM' with 'update' action.
 * (e.g., used for RBAC management, discussion moderation, etc.)
 */
export function isSystemAdmin(
    user: UserWithPermissions | null | undefined,
    action: PermissionAction | string = 'update'
): boolean {
    return hasPermission(user, 'SYSTEM', action);
}

export type PermissionRequirement = readonly [string, PermissionAction | string];

/**
 * Checks if a user satisfies at least one (module, action) permission requirement
 * (mirrors backend @AnyPerm OR semantics).
 */
export function hasAnyPermission(
    user: UserWithPermissions | null | undefined,
    requirements: ReadonlyArray<PermissionRequirement>
): boolean {
    return requirements.some(([module, action]) => hasPermission(user, module, action));
}

/**
 * Checks if a user can access the RBAC log menu & route (/system/rbac).
 * Matches backend GET /auth/rbac/mode, /readiness, /unclassified (@Perm('SYSTEM', 'view')).
 */
export function canAccessRbacLog(user: UserWithPermissions | null | undefined): boolean {
    return hasPermission(user, 'SYSTEM', 'view');
}
