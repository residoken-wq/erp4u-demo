import { PackageKey } from '../config/packages.ts';

export function productsPackageFlags({ entLoading, isEnabled, canViewProduction }: {
    entLoading: boolean;
    isEnabled: (pkg: PackageKey) => boolean;
    canViewProduction: boolean;
}) {
    const hasProduction = !entLoading && isEnabled(PackageKey.PRODUCTION);
    return { hasProduction, canViewBooking: hasProduction && canViewProduction };
}
