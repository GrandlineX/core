import type {
  ConfigType,
  ICoreCache,
  ICoreClient,
  ICoreKernel,
  ICoreKernelModule,
  ICorePresenter,
  IDataBase,
  QInterfaceSearch,
  QueryInterface,
  RawQuery,
} from '../lib';
import CoreDBCon from './CoreDBCon';
import type CoreEntity from './CoreEntity';
import {
  type ColumnProps,
  type EntityConfig,
  type EUpDateProperties,
  getEntityMeta,
  type IEntity,
} from './annotation';
import {
  buildOrder,
  buildSearch,
  type CoreTransactions,
  entityToRow,
  getRelation,
  MAX_NAME,
  type Relation,
  toSQLName,
  rowToEntity,
  type SQLDialect,
  type SQLSchemaDriver,
  CoreSchema,
  describeEntity,
  toWholeNumber,
} from './sql';

/** The started connections of each kernel */
const connections = new WeakMap<
  object,
  Set<CoreSQLCon<any, any, any, any, any, any, any, any>>
>();

/** Settings of a connection */
export interface SQLOptions {
  /** Log every query */
  printLog?: boolean;

  /** Start of all table names of the module, by default its name */
  prefix?: string;
}

/**
 * Base class for SQL databases. It builds the queries, a subclass provides the
 * connection and the {@link SQLDialect}.
 *
 * All modules of an app share one schema. Their tables start with a prefix, the table of
 * the entity `Card` in the module `task` is `task_card`.
 *
 * @template D - The raw connection
 * @template R - The result of a query in {@link runScripts}
 * @template M - The metadata of a query in {@link queryScript}
 */
export default abstract class CoreSQLCon<
  D,
  R = any,
  M = any,
  K extends ICoreKernel<any> = ICoreKernel<any>,
  X extends IDataBase<any, any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  Y extends ICorePresenter<any> | null = any,
> extends CoreDBCon<D, R, M, K, X, P, C, Y> {
  abstract readonly dialect: SQLDialect;

  abstract readonly schemaDriver: SQLSchemaDriver;

  /** Start of all table names of this module */
  readonly prefix: string;

  /** A new database without its config table */
  private isEmpty = false;

  /**
   * @param schemaName by default the setting `DB_SCHEMA`, or else the `appCode`
   */
  protected constructor(
    dbVersion: string,
    module: ICoreKernelModule<K, X, P, C, Y>,
    options: SQLOptions = {},
    schemaName: string = CoreSQLCon.getSchemaName(module),
  ) {
    super(dbVersion, schemaName, module);
    this.prefix = toSQLName(options.prefix ?? module.getName());
  }

  /** The setting `DB_SCHEMA`, or else the `appCode` */
  static getSchemaName(
    module: ICoreKernelModule<any, any, any, any, any>,
  ): string {
    const kernel = module.getKernel();
    const own = kernel.getConfigStore().get('DB_SCHEMA');
    if (own && toSQLName(own) !== own.toLowerCase()) {
      throw new Error(`DB_SCHEMA is not a valid name: ${own}`);
    }
    return toSQLName(own || kernel.getAppCode());
  }

  /** Find tables of this module as version 3 named them, and return where they are */
  protected abstract findOldTables(): Promise<string | null>;

  /** Give the tables of version 3 their new names */
  protected abstract moveOldTables(): Promise<void>;

  /**
   * Has to be called at the end of {@link connect}, as soon as queries work. Finds out
   * if the tables exist, and moves those of version 3 if `DB_MOVE_TO_PREFIX` is set.
   */
  protected async prepareTables(): Promise<void> {
    this.register();
    const config = this.prefixed('config');
    const hasTables = async () =>
      (await this.schemaDriver.inspect([config])).has(config);
    if (await hasTables()) {
      this.setNew(false);
      return;
    }
    const old = await this.findOldTables();
    if (!old) {
      this.setNew(true);
      return;
    }
    if (!this.canMove()) {
      throw this.moveError(old);
    }
    this.log(`Move tables from ${old} to ${this.tablePath('*')}`);
    await this.moveOldTables();
    if (!(await hasTables())) {
      throw this.lError(`Moving the tables from ${old} failed`);
    }
    this.setNew(false);
  }

  /** The setting `DB_MOVE_TO_PREFIX` allows to move the tables of version 3 */
  protected canMove(): boolean {
    return this.getConfigStore().get('DB_MOVE_TO_PREFIX') === 'true';
  }

  protected moveError(old: string): Error {
    return this.lError(
      `Found tables of version 3 in ${old}. Back up the database, then start once with DB_MOVE_TO_PREFIX=true to move them to ${this.tablePath('*')}`,
    );
  }

  /** Has to be called by {@link disconnect} */
  protected unregister(): void {
    connections.get(this.getKernel())?.delete(this);
  }

  private register(): void {
    const kernel = this.getKernel();
    const all = connections.get(kernel) ?? new Set();
    const mine = this.getTableNames();
    mine.forEach((table) => {
      if (table.length > MAX_NAME) {
        throw this.lError(
          `The table name ${table} is longer than ${MAX_NAME} characters. Set a shorter prefix`,
        );
      }
    });
    all.forEach((el) => {
      // A module can have a second connection
      const isSame = el.getModule().getName() === this.getModule().getName();
      if (el === this || isSame || !this.sharesTables(el)) {
        return;
      }
      const twice =
        el.prefix === this.prefix
          ? this.prefix
          : el.getTableNames().find((table) => mine.includes(table));
      if (twice) {
        throw this.lError(
          `The modules ${el.getModule().getName()} and ${this.getModule().getName()} both use ${twice}. Set another prefix`,
        );
      }
    });
    all.add(this);
    connections.set(kernel, all);
  }

  private getTableNames(): string[] {
    return [
      this.prefixed('config'),
      ...this.getEntityWrappers().map((el) => this.prefixed(el.getTableName())),
    ];
  }

  private sharesTables(
    other: CoreSQLCon<any, any, any, any, any, any, any, any>,
  ): boolean {
    return (
      other.dialect === this.dialect && other.schemaName === this.schemaName
    );
  }

  /** All started connections that use the same tables, this one first */
  private getConnections(): CoreSQLCon<
    any,
    any,
    any,
    any,
    any,
    any,
    any,
    any
  >[] {
    const all = [...(connections.get(this.getKernel()) ?? [])];
    return [this, ...all.filter((el) => el !== this && this.sharesTables(el))];
  }

  /** Name of a table with the prefix of this module */
  prefixed(table: string): string {
    return `${this.prefix}_${table}`;
  }

  /**
   * Table a column refers to. Entities of other modules are found if their database
   * has started before. The `schema` of a `foreignKey` is the name of such a module.
   */
  getRelation(props: ColumnProps): Relation | null {
    const relation = getRelation(props);
    if (!relation) {
      return null;
    }
    const { table, key, schema } = relation;
    const all = this.getConnections();
    if (props.references) {
      const target = props.references();
      const name = getEntityMeta(target.prototype)?.name ?? '';
      const owner = this.getEntities().has(name)
        ? this
        : all.find((el) =>
            [...el.getEntities().values()].some(
              (entity) => entity.constructor === target,
            ),
          );
      return { table: (owner ?? this).prefixed(table), key };
    }
    if (!schema) {
      return { table: this.prefixed(table), key };
    }
    const owner = all.find(
      (el) => el.getModule().getName() === schema || el.prefix === schema,
    );
    return owner ? { table: owner.prefixed(table), key } : relation;
  }

  /**
   * Clear the cache of all entities that a delete in this table may have changed, by
   * the rules `cascade` and `set null`
   */
  async clearDependents(tableName: string): Promise<void> {
    const all = this.getConnections().flatMap((con) =>
      con.getEntityWrappers().map((wrapper) => ({
        wrapper,
        table: con.prefixed(wrapper.getTableName()),
        targets: [...wrapper.getPropMap().values()]
          .filter(
            (el) => el?.onDelete === 'cascade' || el?.onDelete === 'set null',
          )
          .map((el) => con.getRelation(el!)?.table),
      })),
    );
    const found = new Set<string>();
    const visit = (target: string) =>
      all.forEach(({ table, targets }) => {
        if (targets.includes(target) && !found.has(table)) {
          found.add(table);
          visit(table);
        }
      });
    visit(this.prefixed(tableName));
    for (const { wrapper, table } of all) {
      if (found.has(table)) {
        await wrapper.clearCache();
      }
    }
  }

  /** Can be shared by several connections. Throws if there is no connection. */
  protected abstract getTransactions(): CoreTransactions<any>;

  /** Number of rows that a query has changed */
  protected abstract affectedRows(result: R): number;

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.getTransactions().run(fn);
  }

  isInTransaction(): boolean {
    return this.getTransactions().isActive();
  }

  async afterTransaction(fn: () => Promise<void>): Promise<void> {
    await this.getTransactions().after(fn);
  }

  async canUpdate(): Promise<boolean> {
    return !this.isEmpty && super.canUpdate();
  }

  protected setNew(val: boolean): void {
    super.setNew(val);
    this.isEmpty = val;
  }

  protected async createStructure(): Promise<void> {
    await this.runScripts(
      {
        exec: `CREATE TABLE ${this.tablePath('config')}
               (
                   c_key   TEXT NOT NULL,
                   c_value TEXT,
                   PRIMARY KEY (c_key)
               );`,
        param: [],
      },
      {
        exec: `INSERT INTO ${this.tablePath('config')} (c_key, c_value)
               VALUES (${this.dialect.placeholder(1)}, ${this.dialect.placeholder(2)});`,
        param: ['dbversion', this.dbVersion],
      },
    );
    this.isEmpty = false;
  }

  protected async createTables(): Promise<void> {
    await this.getSchema().createTables();
  }

  getSchema(): CoreSchema {
    return new CoreSchema(this);
  }

  async start(): Promise<void> {
    await super.start();
    if (!this.getNew()) {
      await this.reportDifferences();
    }
  }

  /** Without this, a missing column only shows with the first query */
  private async reportDifferences(): Promise<void> {
    try {
      (await this.getSchema().compare()).forEach((el) =>
        this.warn(`Database differs from the entities, ${el}`),
      );
    } catch (e) {
      this.warn('Cannot compare the database with the entities', e);
    }
  }

  async initNewDB(): Promise<void> {
    this.debug('no init');
  }

  async createEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    entity: E,
  ): Promise<E> {
    const serial = [...config.meta.keys()].filter(
      (key) =>
        config.meta.get(key)?.dataType === 'serial' &&
        (entity[key] ?? null) === null,
    );
    if (serial.length > 0) {
      return this.createNumbered(config, entity, serial);
    }
    const [keys, values, param] = entityToRow(this.dialect, config, entity);
    const changed = await this.change({
      exec: `INSERT INTO ${this.tablePath(config.className)}(${keys.join(', ')})
             VALUES (${values.join(', ')});`,
      param,
    });
    if (changed !== 1) {
      throw this.lError('Cant create entity');
    }
    return entity;
  }

  async updateEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    return (await this.updateRows(config, [e_id], entity)) > 0;
  }

  async updateBulkEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    if (e_id.length === 0) {
      return false;
    }
    await this.updateRows(config, e_id, entity);
    return true;
  }

  async getEntityById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
  ): Promise<E | null> {
    const [entity] = await this.getEntityBulkById(config, [e_id]);
    return entity ?? null;
  }

  async getEntityBulkById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string[],
  ): Promise<E[]> {
    if (e_id.length === 0) {
      return [];
    }
    const param: unknown[] = [];
    return this.select(config, `WHERE ${this.idFilter(e_id, param)}`, param);
  }

  async deleteEntityById(className: string, e_id: string): Promise<boolean> {
    return this.deleteEntityBulkById(className, [e_id]);
  }

  async deleteEntityBulkById(
    className: string,
    e_id: string[],
  ): Promise<boolean> {
    if (e_id.length === 0) {
      return false;
    }
    const param: unknown[] = [];
    const deleted = await this.change({
      exec: `DELETE
             FROM ${this.tablePath(className)}
             WHERE ${this.idFilter(e_id, param)};`,
      param,
    });
    return this.isDeleted(deleted, e_id.length);
  }

  async findEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<E | null> {
    const [entity] = await this.getEntityList({ config, search, limit: 1 });
    return entity ?? null;
  }

  async getEntityList<E extends CoreEntity>(
    query: QueryInterface<E>,
  ): Promise<E[]> {
    const { config, search, order } = query;
    const limit = toWholeNumber('limit', query.limit);
    const offset = toWholeNumber('offset', query.offset);
    if (limit === 0) {
      return [];
    }
    const param: unknown[] = [];
    const parts = [
      search ? buildSearch(this.dialect, config, search, param) : '',
      buildOrder(config, order),
      this.dialect.range(limit, offset),
    ];
    return this.select(config, parts.filter(Boolean).join(' '), param);
  }

  async countEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search?: QInterfaceSearch<E>,
  ): Promise<number> {
    const param: unknown[] = [];
    const where = search
      ? buildSearch(this.dialect, config, search, param)
      : '';
    const { rows } = await this.queryScript<{ count: number | string }>({
      exec: `SELECT COUNT(*) AS count FROM ${this.tablePath(config.className)} ${where};`,
      param,
    });
    return Number(rows[0]?.count ?? 0);
  }

  async initEntity<E extends CoreEntity>(
    className: string,
    entity: E,
  ): Promise<boolean> {
    await this.getSchema().createTable(
      describeEntity(this.dialect, this.prefixed(className), entity, (props) =>
        this.getRelation(props),
      ),
    );
    return true;
  }

  async getConfig(key: string): Promise<ConfigType | undefined> {
    const { rows } = await this.queryScript<ConfigType>({
      exec: `SELECT *
             FROM ${this.tablePath('config')}
             WHERE c_key = ${this.dialect.placeholder(1)};`,
      param: [key],
    });
    return rows[0];
  }

  async configExist(key: string): Promise<boolean> {
    return (await this.getConfig(key)) !== undefined;
  }

  async setConfig(key: string, value: string): Promise<boolean> {
    await this.runScripts({
      exec: `INSERT INTO ${this.tablePath('config')} (c_key, c_value)
             VALUES (${this.dialect.placeholder(1)}, ${this.dialect.placeholder(2)})
             ON CONFLICT (c_key) DO UPDATE
             SET c_value = excluded.c_value;`,
      param: [key, value],
    });
    return true;
  }

  async removeConfig(key: string): Promise<void> {
    try {
      await this.runScripts({
        exec: `DELETE
               FROM ${this.tablePath('config')}
               WHERE c_key = ${this.dialect.placeholder(1)};`,
        param: [key],
      });
    } catch (e) {
      this.error(e);
    }
  }

  /** Name of a table with its schema and prefix */
  protected tablePath(name: string): string {
    return `${this.schemaName}.${this.prefixed(name)}`;
  }

  /** Result of a delete */
  protected isDeleted(deleted: number, expected: number): boolean {
    return deleted === expected;
  }

  /** The database sets the numbers of the `serial` fields */
  private async createNumbered<E extends CoreEntity>(
    config: EntityConfig<E>,
    entity: E,
    serial: (keyof E)[],
  ): Promise<E> {
    const table = this.tablePath(config.className);
    const rest = { ...entity };
    serial.forEach((key) => delete rest[key]);
    const [keys, values, param] = entityToRow(this.dialect, config, rest);
    serial.forEach((key) => {
      const next = this.dialect.nextSerial(table, String(key));
      if (next) {
        keys.push(key);
        values.push(next);
      }
    });
    const { rows } = await this.queryScript<any>({
      exec: `INSERT INTO ${table}(${keys.join(', ')})
             VALUES (${values.join(', ')})
             RETURNING ${serial.join(', ')};`,
      param,
    });
    if (rows.length !== 1) {
      throw this.lError('Cant create entity');
    }
    return Object.assign(entity, rowToEntity(this.dialect, config, rows[0]));
  }

  private idFilter(e_id: string[], param: unknown[]): string {
    return this.dialect.oneOf('e_id', e_id, (value) =>
      this.dialect.placeholder(param.push(value)),
    );
  }

  private async change(query: RawQuery): Promise<number> {
    const [result] = await this.runScripts(query);
    return result ? this.affectedRows(result) : 0;
  }

  private async updateRows<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
    entity: EUpDateProperties<E>,
  ): Promise<number> {
    const [, values, param] = entityToRow(this.dialect, config, entity, true);
    return this.change({
      exec: `UPDATE ${this.tablePath(config.className)}
             SET ${values.join(', ')}
             WHERE ${this.idFilter(e_id, param)};`,
      param,
    });
  }

  private async select<E extends IEntity>(
    config: EntityConfig<E>,
    rest: string,
    param: unknown[],
  ): Promise<E[]> {
    const { rows } = await this.queryScript<any>({
      exec: `SELECT * FROM ${this.tablePath(config.className)} ${rest};`,
      param,
    });
    return rows.map((row) => rowToEntity(this.dialect, config, row));
  }
}
