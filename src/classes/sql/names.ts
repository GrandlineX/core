/** Longest name in PostgreSQL. It cuts off longer ones without an error. */
export const MAX_NAME = 63;

/** Turn a name, such as the `appCode`, into one that is valid in SQL without quotes */
export function toSQLName(name: string): string {
  const out = name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return /^[a-z_]/.test(out) ? out : `_${out}`;
}
