export function positiveInt(value: string | undefined, fallback: number): number {
  const raw = value?.trim() ?? '';
  const parsed = Number(raw);
  return /^\d+$/.test(raw) && parsed > 0 && parsed <= 2_147_483_647
    ? parsed
    : fallback;
}
