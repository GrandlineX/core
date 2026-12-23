import type {
  ConfigType,
  ICoreCache,
  ICoreClient,
  ICoreKernel,
  ICorePresenter,
  IDataBase,
  QInterfaceSearch,
  QueryInterface,
  RawQuery,
} from '../lib';
import CoreDBCon from './CoreDBCon';
import type CoreEntity from './CoreEntity';
import type { EntityConfig, EUpDateProperties, IEntity } from './annotation';
import {
  buildOrder,
  buildSearch,
  type CoreTransactions,
  entityToRow,
  rowToEntity,
  type SQLDialect,
  type SQLSchemaDriver,
  CoreSchema,
  describeEntity,
  toWholeNumber,
} from './sql';

/**
 * Base class for SQL databases. It builds the queries, a subclass provides the
 * connection and the {@link SQLDialect}.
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

  /** A new database without its config table */
  private isEmpty = false;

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
      describeEntity(this.dialect, className, entity),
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

  /** Name of a table with its schema */
  protected tablePath(name: string): string {
    return `${this.schemaName}.${name}`;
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
