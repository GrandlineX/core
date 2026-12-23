import type { ColumnProps } from '../annotation';

/**
 * The differences between SQL databases, used by {@link CoreSQLCon} to build its
 * queries.
 */
export interface SQLDialect {
  /** For example `postgres` or `sqlite` */
  readonly name: string;

  /**
   * Placeholder of a parameter
   * @param index position of the parameter, starts with 1
   */
  placeholder(index: number): string;

  /** Convert the value of a field to a parameter */
  toDb(meta: ColumnProps, value: unknown): unknown;

  /** Convert the value of a column to the value of the field */
  fromDb(meta: ColumnProps, value: unknown): unknown;

  /**
   * Condition for a column that has one of the values
   * @param values at least one value
   * @param add adds a parameter and returns its placeholder
   */
  oneOf(
    column: string,
    values: unknown[],
    add: (value: unknown) => string,
  ): string;

  /** `LIMIT` and `OFFSET`, or an empty text without both */
  range(limit?: number, offset?: number): string;
}
