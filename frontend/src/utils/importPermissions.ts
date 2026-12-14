const importModules = {
    materials: ['INVENTORY', 'PRODUCT'],
    products: ['PRODUCT'],
    boms: ['INVENTORY', 'PRODUCT'],
    combos: ['PRODUCT'],
    customers: ['SALES'],
    suppliers: ['INVENTORY'],
    sales: ['SALES'],
    'customer-opening-balances': ['FINANCE'],
};

export type ImportType = keyof typeof importModules;

export function allowedImportTypes(canCreate: (module: string) => boolean): ImportType[] {
    return (Object.keys(importModules) as ImportType[]).filter(type => importModules[type].some(canCreate));
}
