import type {
  EntityOptions,
  ConfigType,
  IBaseDBUpdate,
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
import type {
  ColumnPropMap,
  EntityConfig,
  EUpDateProperties,
  IEntity,
} from './annotation';
import CoreDBCon from './CoreDBCon';
import type { QuerySpec } from './query';
import type { CoreSchema } from './sql';

/**
 * Abstract base class for database prefabs that wrap a CoreDBCon instance.
 * <p>
 * A prefab encapsulates database operations and entity management while
 * providing a unified interface for initializing, updating, and querying
 * the underlying database. Concrete subclasses implement {@link initPrefabDB}
 * to perform prefab‑specific initialization logic.
 *
 * @template T The concrete CoreDBCon type that the prefab operates on.
 * @extends CoreElement
 * @implements IDataBase<unknown, unknown>
 */
export default abstract class CoreDBPrefab<
    T extends CoreDBCon<any, any, any, any, any, any, any>,
  >
  extends CoreElement
  implements IDataBase<unknown, unknown>
{
  db: T;

  constructor(db: T) {
    super(`db${db.getModule().getName()}`, db.getModule());
    this.db = db;
  }

  abstract initPrefabDB(): Promise<void>;

  getEntityMeta(): { key: string; meta: ColumnPropMap<any> }[] {
    return this.db.getEntityMeta();
  }

  getPrefabDB() {
    return this.db;
  }

  setEntityCache(status: boolean) {
    this.db.setEntityCache(status);
  }

  registerEntity<E extends CoreEntity>(
    ent: E,
    options: EntityOptions | boolean = {},
  ): CoreEntityWrapper<E> {
    return this.db.registerEntity<E>(ent, options);
  }

  getEntityWrapper<E extends CoreEntity>(
    className: string,
  ): CoreEntityWrapper<E> {
    return this.db.getEntityWrapper<E>(className);
  }

  setUpdateChain(...chain: IBaseDBUpdate[]): void {
    this.db.setUpdateChain(...chain);
  }

  async canUpdate(): Promise<boolean> {
    return this.db.canUpdate();
  }

  async getCurrenDBVersion(): Promise<string> {
    return this.db.getCurrenDBVersion();
  }

  async update(): Promise<boolean> {
    return this.db.update();
  }

  isConnected(): boolean {
    return this.db.isConnected();
  }

  setConnected(): void {
    this.db.setConnected();
  }

  async start(): Promise<void> {
    this.db.setInitNew(() => this.initPrefabDB());
    await this.db.start();
  }

  async transaction<E>(fn: () => Promise<E>): Promise<E> {
    return this.db.transaction(fn);
  }

  async updateTransaction<E>(fn: () => Promise<E>): Promise<E> {
    return this.db.updateTransaction(fn);
  }

  getSchema(): CoreSchema {
    return this.db.getSchema();
  }

  async clearDependents(tableName: string): Promise<void> {
    await this.db.clearDependents(tableName);
  }

  isInTransaction(): boolean {
    return this.db.isInTransaction();
  }

  async afterTransaction(fn: () => Promise<void>): Promise<void> {
    await this.db.afterTransaction(fn);
  }

  async disconnect(): Promise<boolean> {
    return this.db.disconnect();
  }

  async connect(): Promise<boolean> {
    return this.db.connect();
  }

  async runScripts(...list: RawQuery[]): Promise<any[]> {
    return this.db.runScripts(...list);
  }

  async queryScript<E>(query: RawQuery): Promise<RawQueryResult<E, any>> {
    return this.db.queryScript(query);
  }

  async getConfig(key: string): Promise<ConfigType | undefined> {
    return this.db.getConfig(key);
  }

  async setConfig(key: string, value: string): Promise<boolean> {
    return this.db.setConfig(key, value);
  }

  async configExist(key: string): Promise<boolean> {
    return this.db.configExist(key);
  }

  async removeConfig(key: string): Promise<void> {
    return this.db.removeConfig(key);
  }

  async getRawDBObject(): Promise<unknown> {
    return this.db.getRawDBObject();
  }

  async initNewDB(): Promise<void> {
    await this.db.initNewDB();
    await this.initPrefabDB();
  }

  /**
   * Create new Entity object
   * @param config
   * @param entity
   */
  async createEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    entity: E,
  ): Promise<E> {
    return this.db.createEntity<E>(config, entity);
  }

  /**
   * Update Entity object
   * @param config
   * @param e_id
   * @param entity
   */
  async updateEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    return this.db.updateEntity<E>(config, e_id, entity);
  }

  /**
   * Update Entity objects
   * @param config
   * @param e_id
   * @param entity
   */
  async updateBulkEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    return this.db.updateBulkEntity(config, e_id, entity);
  }

  /**
   * Get Entity object by ID
   * @param config
   * @param id
   */
  async getEntityById<E extends CoreEntity>(
    config: EntityConfig<E>,
    id: string,
  ): Promise<E | null> {
    return this.db.getEntityById<E>(config, id);
  }

  /**
   * Get Entity objects by ID
   * @param config
   * @param id
   */
  async getEntityBulkById<E extends CoreEntity>(
    config: EntityConfig<E>,
    id: string[],
  ): Promise<E[]> {
    return this.db.getEntityBulkById<E>(config, id);
  }

  /**
   * Delete Entity object by ID
   * @param className
   * @param e_id
   */
  async deleteEntityById(className: string, e_id: string): Promise<boolean> {
    return this.db.deleteEntityById(className, e_id);
  }

  /**
   * Delete Entity objects by ID
   * @param className
   * @param e_id
   */
  deleteEntityBulkById(className: string, e_id: string[]): Promise<boolean> {
    return this.db.deleteEntityBulkById(className, e_id);
  }

  /**
   * Get Entity object list
   * @param query
   */
  async getEntityList<E extends CoreEntity>(
    query: QueryInterface<E>,
  ): Promise<E[]> {
    return this.db.getEntityList<E>(query);
  }

  /**
   * Get Entity object list
   * @param config
   * @param search
   */
  async findEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<E | null> {
    return this.db.findEntity<E>(config, search);
  }

  /**
   * Init Entity object list
   * @param className
   * @param entity
   */
  async initEntity<E extends CoreEntity>(
    className: string,
    entity: E,
  ): Promise<boolean> {
    return this.db.initEntity<E>(className, entity);
  }

  countEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search?: QInterfaceSearch<E>,
  ): Promise<number> {
    return this.db.countEntity(config, search ?? {});
  }

  async createEntities<E extends CoreEntity>(
    config: EntityConfig<E>,
    entities: E[],
  ): Promise<E[]> {
    return this.db.createEntities<E>(config, entities);
  }

  async updateWhere<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
    entity: EUpDateProperties<E>,
  ): Promise<number> {
    return this.db.updateWhere<E>(config, search, entity);
  }

  async deleteWhere<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<number> {
    return this.db.deleteWhere<E>(config, search);
  }

  async upsertEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    unique: (keyof E)[],
    entity: E,
  ): Promise<E | null> {
    return this.db.upsertEntity<E>(config, unique, entity);
  }

  async incrementEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    field: keyof E,
    by: number,
  ): Promise<number | null> {
    return this.db.incrementEntity<E>(config, e_id, field, by);
  }

  async runQuery(spec: QuerySpec): Promise<any[]> {
    return this.db.runQuery(spec);
  }

  async countQuery(spec: QuerySpec): Promise<number> {
    return this.db.countQuery(spec);
  }

  /**
   * Run SQL of your own. Values become parameters, entity wrappers the name of their
   * table. Only SQL databases have it.
   */
  async sql<E = any>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<E[]> {
    return this.db.sql<E>(strings, ...values);
  }

  async populate<
    E extends CoreEntity,
    EK extends keyof E,
    R extends CoreEntity,
  >(entity: E, field: EK): Promise<PopulatedResult<E, EK, R>> {
    return this.db.populate(entity, field);
  }

  async populateMany<
    E extends CoreEntity,
    EK extends keyof E,
    R extends CoreEntity,
  >(entity: E[], field: EK): Promise<PopulatedResult<E, EK, R>[]> {
    return this.db.populateMany(entity, field);
  }

  getCache() {
    return this.db.getCache();
  }
}
