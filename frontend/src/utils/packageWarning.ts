const THROTTLE_402_MS = 3000;

export function shouldShowPackageWarning(lastShown: ReadonlyMap<string, number>, pkg: string, now: number) {
    const previous = lastShown.get(pkg);
    return previous === undefined || now - previous >= THROTTLE_402_MS;
}
