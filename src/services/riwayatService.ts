export function sanitizeSnapshot(
  obj: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!obj) return null;
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined) continue;
    if (key.includes('token') || key === 'password' || key.includes('secret')) continue;
    clean[key] = val;
  }
  return clean;
}
