import { XUtil } from '../../utils';
import { type ColumnProps, getColumnMeta, type IEntity } from '../annotation';
import { columnName } from './names';
import type { SQLDialect, SQLSchemaDriver } from './SQLDialect';
import CoreEntityWrapper from '../CoreEntityWrapper';
import { SQLName, sqlQuery } from './sqlQuery';
import {
  constraintName,
  type ColumnState,
  createTableSQL,
  describeColumns,
  describeEntity,
  type ForeignKeyState,
  getKeyFields,
  type Relation,
  sameColumns,
  sameColumnSet,
  sameName,
  type TableState,
} from './tables';

/** What {@link CoreSchema} needs from a database connection */
export interface SchemaConnection {
  readonly schemaName: string;
  readonly dialect: SQLDialect;
  readonly schemaDriver: SQLSchemaDriver;

  /** Name of a table with the prefix of the module */
  prefixed(table: string): string;

  /** Table of an entity with its schema, also of other modules */
  tableOf(wrapper: CoreEntityWrapper<any>): string;

  /** Table a column refers to, with the prefix of its module */
  getRelation(props: ColumnProps): Relation | null;

  /** Entities by their class name */
  getEntities(): Map<string, IEntity>;

  runScripts(...list: { exec: string; param: any[] }[]): Promise<unknown>;

  queryScript<E>(query: { exec: string; param: any[] }): Promise<{ rows: E[] }>;
}

export interface ColumnOptions {
  /**
   * Value for the rows that exist already. Needed for a column that cannot be null
   * and has no default.
   */
  fill?: unknown;

  /** Describe the column here if the class does not have it (any more) */
  column?: ColumnProps;
}

const asList = (fields: string | string[]) =>
  Array.isArray(fields) ? fields : [fields];

/**
 * Creates and changes the tables of a module in a SQL database. Tables are named by
 * the class of their entity, the prefix of the module is added. Every function first
 * checks if its work is already done, so an update also works if a table was created
 * from a newer class.
 */
export class CoreSchema {
  private readonly con: SchemaConnection;

  constructor(con: SchemaConnection) {
    this.con = con;
  }

  /** Name of a table with its schema */
  tableName(className: string): SQLName {
    return new SQLName(`${this.con.schemaName}.${this.toTable(className)}`);
  }

  /**
   * Run SQL of your own. Values become parameters, entity wrappers the name of their
   * table.
   */
  async sql<E = any>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<E[]> {
    const query = sqlQuery(
      this.con.dialect,
      strings,
      values.map((el) =>
        el instanceof CoreEntityWrapper
          ? new SQLName(this.con.tableOf(el))
          : el,
      ),
    );
    return (await this.con.queryScript<E>(query)).rows;
  }

  /**
   * Create the tables of all entities, or of one and those it refers to. Tables that
   * exist stay as they are.
   * @param repair add missing foreign keys to tables that exist, after a creation that
   * was not finished
   */
  async createTables(className?: string, repair = false): Promise<void> {
    const known = this.describeAll();
    const existing = await this.con.schemaDriver.inspect([...known.keys()]);
    const order: TableState[] = [];
    const visited = new Set<string>(existing.keys());

    const visit = (table: TableState) => {
      if (visited.has(table.name)) {
        return;
      }
      visited.add(table.name);
      table.foreignKeys
        .filter((el) => !el.schema)
        .forEach((el) => {
          const target = known.get(el.table);
          if (target) {
            visit(target);
          }
        });
      order.push(table);
    };
    if (className) {
      visit(this.describe(className));
    } else {
      known.forEach(visit);
    }

    const done = new Set(existing.keys());
    const later: [TableState, ForeignKeyState[]][] = [];
    for (const table of order) {
      done.add(table.name);
      // Tables that refer to each other
      const missing = this.con.dialect.forwardReferences
        ? []
        : table.foreignKeys.filter(
            (el) => !el.schema && known.has(el.table) && !done.has(el.table),
          );
      const now = {
        ...table,
        foreignKeys: table.foreignKeys.filter((el) => !missing.includes(el)),
      };
      await this.createTable(now);
      if (missing.length > 0) {
        later.push([now, missing]);
      }
    }
    if (repair) {
      existing.forEach((table, name) => {
        const missing = known
          .get(name)!
          .foreignKeys.filter(
            (el) => !table.foreignKeys.some((key) => this.sameKey(key, el)),
          );
        if (missing.length > 0) {
          later.push([table, missing]);
        }
      });
    }
    for (const [table, missing] of later) {
      await this.con.schemaDriver.change(table, {
        ...table,
        foreignKeys: [...table.foreignKeys, ...missing],
      });
    }
  }

  /** Create a table and its indexes */
  async createTable(table: TableState): Promise<void> {
    const { dialect, schemaName } = this.con;
    await this.run(createTableSQL(dialect, schemaName, table));
    if (dialect.inlineIndexes) {
      return;
    }
    for (const { name, columns } of table.indexes) {
      await this.run(
        dialect.createIndex(schemaName, table.name, name, this.names(columns)),
      );
    }
  }

  async renameTable(from: string, to: string): Promise<void> {
    const old = this.toTable(from);
    const name = this.toTable(to);
    const tables = await this.con.schemaDriver.inspect([old, name]);
    const table = tables.get(old);
    if (tables.has(name)) {
      if (table) {
        throw new Error(`Cannot rename ${old}, ${name} exists already`);
      }
      return;
    }
    if (!table) {
      throw new Error(`Table ${old} not found`);
    }
    await this.con.schemaDriver.rename(table, name);
  }

  async dropTable(className: string): Promise<void> {
    await this.run(`DROP TABLE IF EXISTS ${this.tableName(className)};`);
  }

  async addColumn(
    className: string,
    field: string,
    options: ColumnOptions = {},
  ): Promise<void> {
    const before = await this.load(className);
    const exists = before.columns.some((el) => sameName(el.name, field));
    if (exists && this.con.dialect.transactionalDDL !== false) {
      return;
    }
    const { props, state: target } = this.describeColumn(
      className,
      field,
      options.column,
    );
    const [column] = target.columns;
    const table = this.tableName(className);
    const { schemaDriver } = this.con;
    if (exists) {
      // A former try may have stopped in the middle
      if (props.dataType !== 'serial') {
        await this.alterColumn(className, field, options);
      }
      if (target.unique.length > 0) {
        await this.addUnique(className, field);
      }
      if (target.foreignKeys.length > 0) {
        await this.addForeignKey(className, field, options.column);
      }
    } else if (props.dataType === 'serial') {
      await schemaDriver.fillSerial(before.name, field);
      if (props.unique) {
        await this.addUnique(className, field);
      }
    } else {
      await this.run(
        `ALTER TABLE ${table} ADD COLUMN ${this.name(field)} ${column.type};`,
      );
      await this.fill(className, field, props, options);
      const added = {
        ...before,
        columns: [
          ...before.columns,
          { name: field, type: column.type, nullable: true },
        ],
      };
      await schemaDriver.change(added, {
        ...added,
        columns: [...before.columns, column],
        unique: [...before.unique, ...target.unique],
        foreignKeys: [...before.foreignKeys, ...target.foreignKeys],
      });
    }
    for (const { columns } of target.indexes) {
      await this.addIndex(className, columns);
    }
  }

  async renameColumn(
    className: string,
    from: string,
    to: string,
  ): Promise<void> {
    const { name, columns } = await this.load(className);
    const has = (field: string) =>
      columns.some((el) => sameName(el.name, field));
    if (has(to)) {
      if (has(from)) {
        throw new Error(`Cannot rename ${name}.${from}, ${to} exists already`);
      }
      return;
    }
    if (!has(from)) {
      throw new Error(`Column ${name}.${from} not found`);
    }
    await this.run(
      `ALTER TABLE ${this.tableName(className)} RENAME COLUMN ${this.name(from)} TO ${this.name(to)};`,
    );
  }

  /**
   * Change type, default and `NOT NULL` of a column to what the class describes.
   * Constraints and indexes have functions of their own.
   */
  async alterColumn(
    className: string,
    field: string,
    options: ColumnOptions = {},
  ): Promise<void> {
    const before = await this.load(className);
    const old = before.columns.find((el) => sameName(el.name, field));
    if (!old) {
      throw new Error(`Column ${before.name}.${field} not found`);
    }
    const { props, state } = this.describeColumn(
      className,
      field,
      options.column,
    );
    await this.fill(className, field, props, options);
    const [column] = state.columns;
    const [oldType, type] = await this.con.schemaDriver.normalizeTypes([
      old.type,
      column.type,
    ]);
    await this.con.schemaDriver.change(before, {
      ...before,
      columns: before.columns.map((el) =>
        el === old
          ? {
              ...column,
              name: old.name,
              type: oldType === type ? old.type : column.type,
              // The numbers of PostgreSQL are a default value
              default:
                props.dataType === 'serial' ? old.default : column.default,
            }
          : el,
      ),
    });
  }

  /** Delete a column together with all constraints and indexes that use it */
  async dropColumn(className: string, field: string): Promise<void> {
    const before = await this.load(className);
    if (!before.columns.some((el) => sameName(el.name, field))) {
      return;
    }
    const uses = ({ columns }: { columns: string[] }) =>
      columns.some((el) => sameName(el, field));
    const free = {
      ...before,
      unique: before.unique.filter((el) => !uses(el)),
      foreignKeys: before.foreignKeys.filter((el) => !uses(el)),
    };
    await this.con.schemaDriver.change(before, free);
    for (const { name } of before.indexes.filter(uses)) {
      await this.dropIndexByName({ ...free, indexes: before.indexes }, name);
    }
    await this.run(
      `ALTER TABLE ${this.tableName(className)} DROP COLUMN ${this.name(field)};`,
    );
  }

  async addIndex(className: string, fields: string | string[]): Promise<void> {
    const table = await this.load(className);
    const columns = asList(fields);
    if (CoreSchema.hasIndex(table, columns)) {
      return;
    }
    await this.useAsKey(className, columns);
    await this.run(
      this.con.dialect.createIndex(
        this.con.schemaName,
        table.name,
        constraintName(table.name, columns, 'idx'),
        this.names(columns),
      ),
    );
  }

  async dropIndex(className: string, fields: string | string[]): Promise<void> {
    const table = await this.load(className);
    const found = table.indexes.filter(
      (el) =>
        !el.unique && !el.special && sameColumns(el.columns, asList(fields)),
    );
    for (const { name } of found) {
      await this.dropIndexByName(table, name);
    }
    await this.freeKeys(className, asList(fields));
  }

  async addUnique(className: string, fields: string | string[]): Promise<void> {
    const columns = asList(fields);
    if (CoreSchema.hasUnique(await this.load(className), columns)) {
      return;
    }
    await this.useAsKey(className, columns);
    const before = await this.load(className);
    await this.con.schemaDriver.change(before, {
      ...before,
      unique: [
        ...before.unique,
        { name: constraintName(before.name, columns, 'key'), columns },
      ],
    });
  }

  async dropUnique(
    className: string,
    fields: string | string[],
  ): Promise<void> {
    const before = await this.load(className);
    const columns = asList(fields);
    const isIt = (el: { columns: string[] }) =>
      sameColumnSet(el.columns, columns);
    for (const { name } of before.indexes.filter(
      (el) => el.unique && !el.special && isIt(el),
    )) {
      await this.dropIndexByName(before, name);
    }
    if (before.unique.some(isIt)) {
      const indexes = before.indexes.filter((el) => !(el.unique && isIt(el)));
      await this.con.schemaDriver.change(
        { ...before, indexes },
        {
          ...before,
          indexes,
          unique: before.unique.filter((el) => !isIt(el)),
        },
      );
    }
    await this.freeKeys(className, columns);
  }

  /**
   * Add the foreign key of a column as the class describes it. One that exists with
   * another target or rule is replaced.
   */
  async addForeignKey(
    className: string,
    field: string,
    column?: ColumnProps,
  ): Promise<void> {
    let before = await this.load(className);
    const { state } = this.describeColumn(className, field, column);
    const [key] = state.foreignKeys;
    if (!key) {
      throw new Error(`${className}.${field} does not refer to another entity`);
    }
    if (before.foreignKeys.some((el) => this.sameKey(el, key))) {
      return;
    }
    await this.useAsKey(className, [field]);
    before = await this.load(className);
    await this.con.schemaDriver.change(before, {
      ...before,
      foreignKeys: [
        ...before.foreignKeys.filter(
          (el) => !sameColumns(el.columns, key.columns),
        ),
        key,
      ],
    });
  }

  async dropForeignKey(className: string, field: string): Promise<void> {
    const before = await this.load(className);
    const foreignKeys = before.foreignKeys.filter(
      (el) => !sameColumns(el.columns, [field]),
    );
    if (foreignKeys.length < before.foreignKeys.length) {
      await this.con.schemaDriver.change(before, { ...before, foreignKeys });
      await this.freeKeys(className, [field]);
    }
  }

  /** Add the conditions of `@Check` that the table does not have yet */
  async addChecks(className: string): Promise<void> {
    const before = await this.load(className);
    const missing = this.describe(className).checks.filter(
      (el) => !before.checks.some((other) => sameName(other.name, el.name)),
    );
    if (missing.length > 0) {
      await this.con.schemaDriver.change(before, {
        ...before,
        checks: [...before.checks, ...missing],
      });
    }
  }

  /** Remove the conditions that the class does not have any more */
  async dropChecks(className: string): Promise<void> {
    const before = await this.load(className);
    const wanted = this.describe(className).checks;
    const checks = before.checks.filter((el) =>
      wanted.some((other) => sameName(other.name, el.name)),
    );
    if (checks.length < before.checks.length) {
      await this.con.schemaDriver.change(before, { ...before, checks });
    }
  }

  /**
   * Convert all fields with the `dataType` `date` from local time to UTC. Run it
   * exactly once, a second run shifts them again.
   * @param zone time zone the app ran in, such as `Europe/Berlin`
   * @param skip fields that are in UTC already, by class name
   */
  async convertDatesToUTC(
    zone: string,
    skip: Record<string, string[]> = {},
  ): Promise<void> {
    const entities = this.con.getEntities();
    const unknown = Object.keys(skip).filter((el) => !entities.has(el));
    if (unknown.length > 0) {
      throw new Error(`Unknown entity: ${unknown.join(', ')}`);
    }
    const fields = [...entities].map(([className, entity]) => ({
      table: this.toTable(className),
      columns: this.dateFields(entity).filter(
        (el) => !skip[className]?.includes(el),
      ),
    }));
    const tables = await this.con.schemaDriver.inspect(
      fields.map((el) => el.table),
    );
    for (const { table, columns } of fields) {
      const state = tables.get(table);
      const found = columns.filter((el) =>
        state?.columns.some((column) => sameName(column.name, el)),
      );
      if (state && found.length > 0) {
        await this.con.schemaDriver.convertToUTC(state, found, zone);
      }
    }
  }

  /** Differences between the entities and their tables, in words */
  async compare(): Promise<string[]> {
    const known = this.describeAll();
    const tables = await this.con.schemaDriver.inspect([...known.keys()]);
    const types = [
      ...new Set(
        [...known.values(), ...tables.values()].flatMap((table) =>
          table.columns.map((el) => el.type),
        ),
      ),
    ];
    const normalized = await this.con.schemaDriver.normalizeTypes(types);
    const typeOf = (type: string) => normalized[types.indexOf(type)];

    return [...known.values()].flatMap((entity) => {
      const table = tables.get(entity.name);
      if (!table) {
        return [`${entity.name}: the table is missing`];
      }
      return this.compareTable(entity, table, typeOf).map(
        (el) => `${entity.name}: ${el}`,
      );
    });
  }

  private compareTable(
    entity: TableState,
    table: TableState,
    typeOf: (type: string) => string,
  ): string[] {
    const out: string[] = [];
    entity.columns.forEach((column) => {
      const found = table.columns.find((el) => sameName(el.name, column.name));
      if (!found) {
        out.push(`column ${column.name} is missing`);
        return;
      }
      if (typeOf(found.type) !== typeOf(column.type)) {
        out.push(
          `column ${column.name} has the type ${found.type} instead of ${column.type}`,
        );
      }
      const isKey = entity.primaryKey.some((el) => sameName(el, column.name));
      if (!isKey && found.nullable !== column.nullable) {
        out.push(
          `column ${column.name} ${found.nullable ? 'allows null' : 'does not allow null'}`,
        );
      }
    });
    table.columns
      .filter(
        (el) =>
          !el.nullable &&
          el.default === undefined &&
          !entity.columns.some((column) => sameName(column.name, el.name)),
      )
      .forEach((el) =>
        out.push(
          `column ${el.name} is not part of the entity and needs a value, new objects fail`,
        ),
      );
    entity.unique
      .filter((el) => !CoreSchema.hasUnique(table, el.columns))
      .forEach((el) =>
        out.push(`unique (${el.columns.join(', ')}) is missing`),
      );
    entity.indexes
      .filter((el) => !CoreSchema.hasIndex(table, el.columns))
      .forEach((el) => out.push(`index (${el.columns.join(', ')}) is missing`));
    entity.foreignKeys
      .filter((el) => !table.foreignKeys.some((key) => this.sameKey(key, el)))
      .forEach((el) =>
        out.push(
          `foreign key (${el.columns.join(', ')}) to ${el.table} is missing or has another rule`,
        ),
      );
    entity.checks
      .filter((el) => !table.checks.some((own) => sameName(own.name, el.name)))
      .forEach((el) => out.push(`check ${el.name} is missing`));
    return out;
  }

  private static hasIndex(table: TableState, columns: string[]): boolean {
    return [
      ...table.indexes.filter((el) => !el.special),
      ...table.unique,
      { columns: table.primaryKey },
    ].some((el) => sameColumns(el.columns, columns));
  }

  private static hasUnique(table: TableState, columns: string[]): boolean {
    return [
      ...table.unique,
      ...table.indexes.filter((el) => el.unique && !el.special),
      { columns: table.primaryKey },
    ].some((el) => sameColumnSet(el.columns, columns));
  }

  private sameKey(a: ForeignKeyState, b: ForeignKeyState): boolean {
    const schema = (el: ForeignKeyState) => el.schema ?? this.con.schemaName;
    const rule = ({ onDelete }: ForeignKeyState) =>
      this.con.dialect.restrictIsDefault && onDelete === 'restrict'
        ? undefined
        : onDelete;
    return (
      sameColumns(a.columns, b.columns) &&
      sameColumns(a.references, b.references) &&
      sameName(a.table, b.table) &&
      sameName(schema(a), schema(b)) &&
      rule(a) === rule(b)
    );
  }

  /**
   * Some databases have a type of its own for text in keys and indexes. Give it to
   * columns that become part of one.
   */
  private async useAsKey(className: string, columns: string[]): Promise<void> {
    const { dialect } = this.con;
    const keyType = dialect.type('string', true);
    if (keyType === dialect.type('string')) {
      return;
    }
    await this.changeTypes(className, (el, text) =>
      el.type === text && columns.some((column) => sameName(column, el.name))
        ? keyType
        : undefined,
    );
  }

  /** The opposite of {@link useAsKey}, the type is the one of the class again */
  private async freeKeys(className: string, columns: string[]): Promise<void> {
    const { dialect } = this.con;
    if (dialect.type('string', true) === dialect.type('string')) {
      return;
    }
    const wanted = this.describe(className).columns;
    const { primaryKey, unique, indexes, foreignKeys } =
      await this.load(className);
    const used = [
      ...primaryKey,
      ...[...unique, ...indexes, ...foreignKeys].flatMap((el) => el.columns),
    ];
    const free = columns.filter(
      (el) => !used.some((column) => sameName(column, el)),
    );
    await this.changeTypes(className, (el) =>
      free.some((column) => sameName(column, el.name))
        ? wanted.find(
            (column) =>
              sameName(column.name, el.name) &&
              column.type === dialect.type('string'),
          )?.type
        : undefined,
    );
  }

  private async changeTypes(
    className: string,
    typeOf: (column: ColumnState, text: string) => string | undefined,
  ): Promise<void> {
    const before = await this.load(className);
    const [text] = await this.con.schemaDriver.normalizeTypes([
      this.con.dialect.type('string'),
    ]);
    const columns = before.columns.map((el) => ({
      ...el,
      type: typeOf(el, text!) ?? el.type,
    }));
    if (columns.some((el, i) => el.type !== before.columns[i]!.type)) {
      await this.con.schemaDriver.change(before, { ...before, columns });
    }
  }

  private name(column: string): string {
    return columnName(this.con.dialect, column);
  }

  private names(columns: string[]): string[] {
    return columns.map((el) => this.name(el));
  }

  /** Write a value to rows without one, and check that a needed one is there */
  private async fill(
    className: string,
    field: string,
    props: ColumnProps,
    options: ColumnOptions,
  ): Promise<void> {
    const table = this.tableName(className);
    const { dialect } = this.con;
    const name = this.name(field);
    const value = options.fill !== undefined ? options.fill : props.default;
    if (value !== undefined && value !== null) {
      await this.con.runScripts({
        exec: `UPDATE ${table} SET ${name} = ${dialect.placeholder(1)} WHERE ${name} IS NULL;`,
        param: [dialect.toDb(props, value)],
      });
    }
    if (!props.canBeNull) {
      const { rows } = await this.con.queryScript({
        exec: `SELECT 1 FROM ${table} WHERE ${name} IS NULL LIMIT 1;`,
        param: [],
      });
      if (rows.length > 0) {
        throw new Error(
          `${table}.${field} cannot be null, but there are rows without a value. Set "fill"`,
        );
      }
    }
  }

  private async load(className: string): Promise<TableState> {
    const name = this.toTable(className);
    const table = (await this.con.schemaDriver.inspect([name])).get(name);
    if (!table) {
      throw new Error(`Table ${name} not found`);
    }
    return table;
  }

  private describe(className: string): TableState {
    const entity = this.con.getEntities().get(className);
    if (!entity) {
      throw new Error(`Entity not registered: ${className}`);
    }
    return describeEntity(
      this.con.dialect,
      this.toTable(className),
      entity,
      this.resolve,
    );
  }

  private describeAll(): Map<string, TableState> {
    return new Map(
      [...this.con.getEntities().keys()].map((className) => {
        const table = this.describe(className);
        return [table.name, table];
      }),
    );
  }

  private describeColumn(
    className: string,
    field: string,
    column?: ColumnProps,
  ): { props: ColumnProps; state: TableState } {
    const entity = this.con.getEntities().get(className);
    const props = column ?? (entity && getColumnMeta(entity, field as never));
    if (!props) {
      throw new Error(
        `${className} has no field ${field}. Describe it with "column"`,
      );
    }
    const table = this.toTable(className);
    return {
      props,
      state: describeColumns(
        this.con.dialect,
        table,
        [[field, props]],
        this.resolve,
        entity ? getKeyFields(entity) : [],
      ),
    };
  }

  private dateFields(entity: IEntity): string[] {
    return Object.keys(entity).filter(
      (key) => getColumnMeta(entity, key as never)?.dataType === 'date',
    );
  }

  private async dropIndexByName(
    table: TableState,
    name: string,
  ): Promise<void> {
    const { schemaDriver, dialect, schemaName } = this.con;
    if (schemaDriver.dropIndex) {
      await schemaDriver.dropIndex(table, name);
    } else {
      await this.run(dialect.dropIndex(schemaName, table.name, name));
    }
  }

  private async run(exec: string): Promise<void> {
    await this.con.runScripts({ exec, param: [] });
  }

  private toTable(className: string): string {
    return this.con.prefixed(XUtil.camelToSnakeCase(className));
  }

  private readonly resolve = (props: ColumnProps) =>
    this.con.getRelation(props);
}
