import type {
  ConfigType,
  IBaseDBUpdate,
  EntityOptions,
  ICoreCache,
  ICoreClient,
  ICoreKernel,
  ICoreKernelModule,
  ICorePresenter,
  IDataBase,
  PopulatedResult,
  QInterfaceSearch,
  QueryInterface,
  RawQuery,
  RawQueryResult,
} from '../lib';
import CoreEntity from './CoreEntity';
import CoreEntityWrapper from './CoreEntityWrapper';
import CoreElement from './CoreElement';
import populateFrom from './populate';
import {
  type ColumnPropMap,
  type ColumnProps,
  type EntityConfig,
  type EUpDateProperties,
  getColumnMeta,
  type IEntity,
  validateEntity,
} from './annotation';
import type { QuerySpec } from './query';
import type { CoreSchema } from './sql';
import { getRelation, sameName } from './sql/tables';
import { XUtil } from '../utils';

export default abstract class CoreDBCon<
    D,
    R = any,
    M = any,
    K extends ICoreKernel<any> = ICoreKernel<any>,
    X extends IDataBase<any, any> | null = any,
    P extends ICoreClient | null = any,
    C extends ICoreCache | null = any,
    Y extends ICorePresenter<any> | null = any,
  >
  extends CoreElement<K, X, P, C, Y>
  implements IDataBase<D>
{
  dbVersion: string;

  updater: IBaseDBUpdate | null;

  public schemaName: string;

  private connected: boolean;

  private cacheEnabled: boolean;

  private wrapperMap: Map<string, CoreEntityWrapper<any>>;

  private isNew: boolean;

  private initNew: (() => Promise<void>) | null;

  protected constructor(
    dbVersion: string,
    schemaName: string,
    module: ICoreKernelModule<K, X, P, C, Y>,
  ) {
    super(`db${module.getName()}`, module);
    this.wrapperMap = new Map<string, CoreEntityWrapper<any>>();
    this.connected = false;
    this.dbVersion = dbVersion;
    this.updater = null;
    this.schemaName = schemaName;
    this.isNew = false;
    this.initNew = null;
    this.cacheEnabled = false;
    this.debug = this.debug.bind(this);
  }

  /**
   * Turns the entity cache on or off for all entities that are registered after
   * this call. Entities that are already registered keep their setting.
   */
  setEntityCache(status: boolean) {
    this.cacheEnabled = status;
  }

  /**
   * Make an entity known to the connection
   * @param options cache of the entity, `true` turns it off
   */
  registerEntity<E extends CoreEntity>(
    ent: E,
    options: EntityOptions | boolean = {},
  ): CoreEntityWrapper<E> {
    if (!validateEntity(ent)) {
      this.error(`Invalid Entity: ${ent.constructor.name}`);
      throw this.lError('Invalid Entity');
    }
    const cName = XUtil.getEntityNames(ent);
    const { cache = this.cacheEnabled } =
      typeof options === 'boolean'
        ? { cache: options ? false : undefined }
        : options;
    const wrapper = new CoreEntityWrapper(
      this,
      cName.tableName,
      () => {
        return ent;
      },
      !cache,
      () => this.getModuleCache(),
      typeof cache === 'object' ? cache : {},
    );
    this.wrapperMap.set(cName.className, wrapper);
    return wrapper;
  }

  getEntityWrapper<E extends CoreEntity>(
    className: string,
  ): CoreEntityWrapper<E> {
    if (!this.wrapperMap.has(className)) {
      throw this.lError(`Entity not registered: ${className}`);
    }
    return this.wrapperMap.get(className)!;
  }

  /** Wrappers of all registered entities */
  getEntityWrappers(): CoreEntityWrapper<any>[] {
    return [...this.wrapperMap.values()];
  }

  getEntityMeta() {
    const out: { key: string; meta: ColumnPropMap<any> }[] = [];
    this.wrapperMap.forEach((value, key) => {
      out.push({
        key,
        meta: value.getPropMap(),
      });
    });
    return out;
  }

  setUpdateChain(...chain: IBaseDBUpdate[]): void {
    const [first] = chain;
    if (!first) {
      this.error('No element in update chain');
      return;
    }
    this.updater = first;
    chain.forEach((el, index) => {
      if (index < chain.length - 1) {
        el.setNext(chain[index + 1]);
      }
    });
  }

  async canUpdate(): Promise<boolean> {
    const version = await this.getConfig('dbversion');
    if (version) {
      return version.c_value !== this.dbVersion;
    }
    return false;
  }

  async getCurrenDBVersion(): Promise<string> {
    const version = await this.getConfig('dbversion');
    return version?.c_value ?? '';
  }

  async update(): Promise<boolean> {
    if (!(await this.canUpdate())) {
      return true;
    }
    const version = await this.getCurrenDBVersion();
    const update = this.updater?.find(version);
    if (!update) {
      throw this.lError(
        `No update found for database version ${version}, needed is version ${this.dbVersion}`,
      );
    }
    const result = await update.update();
    if (result && (await this.canUpdate())) {
      throw this.lError(
        `The updates end at database version ${await this.getCurrenDBVersion()}, needed is version ${this.dbVersion}`,
      );
    }
    return result;
  }

  isConnected(): boolean {
    return this.connected;
  }

  setConnected(): void {
    this.connected = true;
  }

  async start(): Promise<void> {
    if (!(await this.connect())) {
      this.error('Cant connect to Database');
      process.exit(3);
    }
    await this.update();
    if (!this.isNew) {
      return;
    }
    await this.createDatabase(async () => {
      await this.initNewDB();
      await this.initNew?.();
    });
  }

  /**
   * Create a new database. All or nothing, otherwise the next start takes it for
   * complete.
   * @param init has to run after the tables are created
   */
  protected async createDatabase(init: () => Promise<void>): Promise<void> {
    await this.transaction(async () => {
      await this.createStructure();
      await this.createTables();
      await init();
    });
  }

  /**
   * Function that runs after {@link initNewDB} if the database is new
   */
  setInitNew(fn: () => Promise<void>): void {
    this.initNew = fn;
  }

  /**
   * Create what a new database needs before its entities, such as the config table
   */
  protected async createStructure(): Promise<void> {
    this.debug('no structure');
  }

  /**
   * Create the tables of all entities of a new database
   */
  protected async createTables(): Promise<void> {
    for (const wrapper of this.wrapperMap.values()) {
      await wrapper.init();
    }
  }

  /** The registered entities by their class name */
  getEntities(): Map<string, CoreEntity> {
    return new Map(
      [...this.wrapperMap].map(([name, wrapper]) => [name, wrapper.getIns()]),
    );
  }

  /**
   * Create and change tables. Only SQL databases have it.
   */
  getSchema(): CoreSchema {
    throw this.lError('This database has no tables that can be changed');
  }

  /**
   * The transaction of a {@link CoreDBUpdate}
   */
  async updateTransaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.transaction(fn);
  }

  /**
   * Clear the cache of all entities that a delete in this table may have changed
   */
  async clearDependents(tableName: string): Promise<void> {
    this.verbose('no dependents', tableName);
  }

  /**
   * Run a function in a transaction. All calls within belong to it, also those of the
   * entity wrappers. An error undoes all changes and is passed on. A transaction
   * within another one only undoes its own changes.
   *
   * {@link getRawDBObject} does not take part in it.
   *
   * This base class only runs the function and undoes nothing. {@link CoreSQLCon}
   * supports transactions.
   */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }

  /**
   * True if the current code runs in a transaction
   */
  isInTransaction(): boolean {
    return false;
  }

  /**
   * Run a function as soon as the current transaction is over, whether it was saved
   * or not. Without a transaction it runs right away.
   */
  async afterTransaction(fn: () => Promise<void>): Promise<void> {
    await fn();
  }

  abstract disconnect(): Promise<boolean>;

  abstract connect(): Promise<boolean>;

  abstract runScripts(...list: RawQuery[]): Promise<R[]>;

  abstract queryScript<E>(query: RawQuery): Promise<RawQueryResult<E, M>>;

  abstract getConfig(key: string): Promise<ConfigType | undefined>;

  abstract setConfig(key: string, value: string): Promise<boolean>;

  abstract configExist(key: string): Promise<boolean>;

  abstract removeConfig(key: string): Promise<void>;

  abstract getRawDBObject(): D | null;

  abstract initNewDB(): Promise<void>;

  /**
   * Create new Entity object
   * @param config
   * @param entity
   */
  abstract createEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    entity: E,
  ): Promise<E>;

  /**
   * Update Entity object
   * @param config
   * @param e_id
   * @param entity
   */
  abstract updateEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    entity: EUpDateProperties<E>,
  ): Promise<boolean>;

  /**
   * Update Entity objects
   * @param config
   * @param e_id
   * @param entity
   */
  abstract updateBulkEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
    entity: EUpDateProperties<E>,
  ): Promise<boolean>;

  /**
   * Get Entity object by ID
   * @param config
   * @param e_id
   */
  abstract getEntityById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
  ): Promise<E | null>;
  /**
   * Get Entity object by ID
   * @param config
   * @param e_id
   */
  abstract getEntityBulkById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string[],
  ): Promise<E[]>;

  /**
   * Delete Entity object by ID
   * @param className
   * @param e_id
   */
  abstract deleteEntityById(className: string, e_id: string): Promise<boolean>;

  /**
   * Delete Entity objects by ID
   * @param className
   * @param e_id
   */
  abstract deleteEntityBulkById(
    className: string,
    e_id: string[],
  ): Promise<boolean>;

  /**
   * Get Entity object list
   * @param query search query config
   */
  abstract getEntityList<E extends CoreEntity>(
    query: QueryInterface<E>,
  ): Promise<E[]>;

  /**
   * Get Entity object list
   * @param config
   * @param search
   */
  abstract findEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<E | null>;

  /**
   * Init Entity object list
   * @param className
   * @param entity
   */
  abstract initEntity<E extends CoreEntity>(
    className: string,
    entity: E,
  ): Promise<boolean>;
  abstract countEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<number>;

  /** Create several objects, all or none */
  async createEntities<E extends CoreEntity>(
    config: EntityConfig<E>,
    entities: E[],
  ): Promise<E[]> {
    return this.transaction(async () => {
      const out: E[] = [];
      for (const entity of entities) {
        out.push(await this.createEntity(config, entity));
      }
      return out;
    });
  }

  /** Change all objects that match, and return their number */
  async updateWhere<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
    entity: EUpDateProperties<E>,
  ): Promise<number> {
    const ids = await this.findIds(config, search);
    if (ids.length > 0) {
      await this.updateBulkEntity(config, ids, entity);
    }
    return ids.length;
  }

  /** Delete all objects that match, and return their number */
  async deleteWhere<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<number> {
    const ids = await this.findIds(config, search);
    if (ids.length > 0) {
      await this.deleteEntityBulkById(config.className, ids);
    }
    return ids.length;
  }

  /**
   * Create an object, or change the one with the same values in the unique fields.
   * Returns null if the database cannot do it in one step.
   */
  async upsertEntity<E extends CoreEntity>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    config: EntityConfig<E>,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    unique: (keyof E)[],
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    entity: E,
  ): Promise<E | null> {
    return null;
  }

  /** Add to a number and return the result, or null without such an object */
  async incrementEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    field: keyof E,
    by: number,
  ): Promise<number | null> {
    const entity = await this.getEntityById(config, e_id);
    if (!entity) {
      return null;
    }
    const value = Number(entity[field] ?? 0) + by;
    await this.updateEntity(config, e_id, {
      [field]: value,
    } as unknown as EUpDateProperties<E>);
    return value;
  }

  /** Run a query of an entity wrapper */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async runQuery(spec: QuerySpec): Promise<any[]> {
    throw this.lError('This database does not support query()');
  }

  /** Number of rows of a query */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async countQuery(spec: QuerySpec): Promise<number> {
    throw this.lError('This database does not support query()');
  }

  /**
   * Run SQL of your own. Values become parameters, entity wrappers the name of their
   * table. Only SQL databases have it.
   */
  async sql<T = any>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> {
    return this.getSchema().sql<T>(strings, ...values);
  }

  private async findIds<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<string[]> {
    return (await this.getEntityList({ config, search })).map((el) => el.e_id);
  }

  /** Entity and key a field refers to, or null if there is none */
  protected findRelated(
    props: ColumnProps,
  ): { wrapper: CoreEntityWrapper<any>; key: string } | null {
    const relation = getRelation(props);
    if (!relation) {
      return null;
    }
    if (relation.schema && relation.schema !== this.getModule().getName()) {
      throw this.lError(
        `This database cannot find entities of the module ${relation.schema}`,
      );
    }
    const wrapper = this.getEntityWrappers().find((el) =>
      sameName(el.getTableName(), relation.table),
    );
    return wrapper ? { wrapper, key: relation.key } : null;
  }

  /**
   * Properties of a field. Objects from the database do not know their class, so the
   * entity is found by its fields.
   */
  private getRelationMeta<E extends CoreEntity>(
    entity: E,
    field: keyof E,
  ): ColumnProps {
    const hasRelation = (el?: ColumnProps | null) =>
      !!(el?.foreignKey || el?.references);
    const own = getColumnMeta(entity, field);
    if (own && hasRelation(own)) {
      return own;
    }
    const fields = (el: Iterable<unknown>) => [...el].sort().join();
    const mine = fields(Object.keys(entity));
    const found = this.getEntityWrappers()
      .filter((el) => fields(el.getPropMap().keys()) === mine)
      .map((el): ColumnProps | undefined => el.getPropMap().get(field));
    const [meta] = found;
    if (!meta || !hasRelation(meta)) {
      throw this.lError(
        `No foreignKey relation metadata found for field "${String(field)}"`,
      );
    }
    if (found.length > 1) {
      throw this.lError(
        `Several entities have the same fields, use populate of the entity wrapper for "${String(field)}"`,
      );
    }
    return meta;
  }

  /** Replace the key in a field by the object it refers to */
  async populate<
    E extends CoreEntity,
    EK extends keyof E,
    Z extends CoreEntity,
  >(entity: E, field: EK): Promise<PopulatedResult<E, EK, Z>> {
    const [result] = await this.populateMany<E, EK, Z>([entity], field);
    return result!;
  }

  /** Replace the key in a field by the object it refers to, with a single query */
  async populateMany<
    E extends CoreEntity,
    EK extends keyof E,
    Z extends CoreEntity,
  >(entity: E[], field: EK): Promise<PopulatedResult<E, EK, Z>[]> {
    const [first] = entity;
    if (!first) {
      return [];
    }
    const related = this.findRelated(this.getRelationMeta(first, field));
    if (!related) {
      throw this.lError(
        `The entity of the field "${String(field)}" is not registered`,
      );
    }
    return populateFrom<E, EK, Z>(entity, field, related.wrapper, related.key);
  }

  getCache(): C | null {
    return this.cacheEnabled ? this.getModuleCache() : null;
  }

  private getModuleCache(): C | null {
    const module = this.getModule();
    return module.hasCache() ? module.getCache() : null;
  }

  /**
   * get the db trigger value
   */
  getNew(): boolean {
    return this.isNew;
  }

  /**
   * trigger the db init
   */
  protected setNew(val: boolean): void {
    this.isNew = val;
  }
}
