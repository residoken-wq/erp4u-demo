export const PRIVATE_FILE_MODULES = new Set(['finance', 'production', 'purchase', 'sales', 'hr']);

// Dots are forbidden in tenant IDs, keeping legacy tenant prefixes distinct.
export function privateModuleFolder(module: string): string {
  return 'm.' + module;
}

export const PRIVATE_FOLDER_PERMISSIONS = new Map(
  [...PRIVATE_FILE_MODULES].map(module => [privateModuleFolder(module), module.toUpperCase()]),
);

export async function hasPrivateUpload(
  key: string,
  exists: (candidate: string) => boolean | Promise<boolean>,
): Promise<boolean> {
  if (await exists(key)) return true;
  const split = key.lastIndexOf('/') + 1;
  const prefix = key.slice(0, split);
  const filename = key.slice(split);
  for (const folder of PRIVATE_FOLDER_PERMISSIONS.keys()) {
    if (await exists(prefix + folder + '/' + filename)) return true;
  }
  return false;
}
