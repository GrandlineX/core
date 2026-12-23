import type { ColumnProps, DataType } from '../annotation';
import type { TableState } from './tables';

/**
 * The differences between SQL databases, used by {@link CoreSQLCon} to build its
 * queries.
 */
export interface SQLDialect {
  /** For example `postgres` or `sqlite`, also the key in `dbType` of a column */
  readonly name: string;

  /** Foreign keys can refer to another schema */
  readonly crossSchema: boolean;

  /** `CREATE TABLE` can refer to a table that does not exist yet */
  readonly forwardReferences: boolean;

  /**
   * Placeholder of a parameter
   * @param index position of the parameter, starts with 1
   */
  placeholder(index: number): string;

  /** Write the name of a column, needed if words of SQL are not allowed as names */
  quote?(column: string): string;

  /**
   * Column type of a data type
   * @param isKey the column is part of a key, a constraint or an index
   */
  type(dataType: DataType, isKey?: boolean): string;

  /**
   * False if a change of tables ends the transaction. An update that fails then
   * continues with the next start instead of being undone.
   */
  readonly transactionalDDL?: boolean;

  /** Create indexes together with their table */
  readonly inlineIndexes?: boolean;

  /** A `serial` column needs an index */
  readonly serialIndex?: boolean;

  /** Added to the end of `CREATE TABLE` */
  readonly tableOptions?: string;

  /** False if `UPDATE` does not know `RETURNING` */
  readonly updateReturning?: boolean;

  /**
   * End of an `INSERT` that changes the existing row instead. By default
   * `ON CONFLICT … DO UPDATE`.
   * @param unique columns of the constraint
   * @param update columns to change, the row has to be returned also without any
   */
  onConflict?(unique: string[], update: string[]): string;

  /**
   * False if {@link onConflict} also applies to other constraints than the wanted one.
   * The row is checked afterwards.
   */
  readonly exactConflict?: boolean;

  /** `ON DELETE RESTRICT` cannot be told from a foreign key without a rule */
  readonly restrictIsDefault?: boolean;

  /** The database ended a transaction because of others, it can be repeated */
  isDeadlock?(error: unknown): boolean;

  /** Convert the value of a field to a parameter */
  toDb(meta: ColumnProps, value: unknown): unknown;

  /** Convert the value of a column to the value of the field */
  fromDb(meta: ColumnProps, value: unknown): unknown;

  /** Convert a value in SQL of your own, where no column is known */
  toParam(value: unknown): unknown;

  /**
   * SQL for the next number of a `serial` column. Undefined if the database does it
   * by itself.
   */
  nextSerial(table: string, column: string): string | undefined;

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

  /** A column in `ORDER BY`. NULL is last with `ASC` and first with `DESC`. */
  sortBy(column: string, order: 'ASC' | 'DESC', canBeNull: boolean): string;

  /** `LIMIT` and `OFFSET`, or an empty text without both */
  range(limit?: number, offset?: number): string;

  createIndex(
    schema: string,
    table: string,
    name: string,
    columns: string[],
  ): string;

  dropIndex(schema: string, table: string, name: string): string;
}

/**
 * Reads and changes the tables of a database, provided by the bundles.
 */
export interface SQLSchemaDriver {
  /** Read tables, those that do not exist are missing in the result */
  inspect(tables: string[]): Promise<Map<string, TableState>>;

  /**
   * Change type, default, `NOT NULL` and the constraints of a table. Columns and
   * indexes are the same before and after.
   */
  change(before: TableState, after: TableState): Promise<void>;

  /** Rename a table together with its constraints and indexes */
  rename(table: TableState, name: string): Promise<void>;

  /** Delete an index if it needs more than one statement of the dialect */
  dropIndex?(table: TableState, name: string): Promise<void>;

  /** Write types in the same way as {@link inspect}, to compare them */
  normalizeTypes(types: string[]): Promise<string[]>;

  /** Number the rows of a new `serial` column */
  fillSerial(table: string, column: string): Promise<void>;

  /** Convert columns with a date and time from local time to UTC */
  convertToUTC(
    table: TableState,
    columns: string[],
    zone: string,
  ): Promise<void>;
}
