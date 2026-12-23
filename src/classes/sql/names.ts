import type { SQLDialect } from './SQLDialect';

/** Longest name in PostgreSQL. It cuts off longer ones without an error. */
export const MAX_NAME = 63;

/** Turn a name, such as the `appCode`, into one that is valid in SQL without quotes */
export function toSQLName(name: string): string {
  const out = name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return /^[a-z_]/.test(out) ? out : `_${out}`;
}

/** Name of a column in SQL */
export const columnName = (dialect: SQLDialect, column: string) =>
  dialect.quote?.(column) ?? column;

export const columnList = (dialect: SQLDialect, columns: string[]) =>
  columns.map((el) => columnName(dialect, el)).join(', ');

/**
 * End of an `INSERT` that changes the existing row instead. Without a change the
 * database would not return the row.
 */
export const onConflict = (
  dialect: SQLDialect,
  unique: string[],
  update: string[],
): string => {
  const names = (list: string[]) => list.map((el) => columnName(dialect, el));
  return (
    dialect.onConflict?.(names(unique), names(update)) ??
    `ON CONFLICT (${unique.join(', ')}) DO UPDATE SET ${(update.length > 0
      ? update
      : unique
    )
      .map((el) => `${el} = excluded.${el}`)
      .join(', ')}`
  );
};
