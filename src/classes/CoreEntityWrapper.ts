import CoreEntity from './CoreEntity';
import type {
  CacheOptions,
  FindOrCreateResult,
  ICoreCache,
  ICoreEntityHandler,
  PopulatedResult,
  QInterface,
  QInterfaceSearch,
} from '../lib';
import {
  type ColumnPropMap,
  type ColumnProps,
  type EntityConfig,
  type EPropertyNames,
  type EUpDateProperties,
  getColumnMeta,
  getEntityConstraints,
} from './annotation';
import CoreCache from './CoreCache';
import { EntityValidator } from '../utils';
import CMap from './CoreMap';
import { CoreQuery, isEmptySearch, SubQuery } from './query';
import populateFrom from './populate';
import { getRelation, sameColumnSet, sameName } from './sql/tables';

/**
 * A wrapper for CoreEntity operations providing a convenient API for CRUD
 * actions, bulk operations, and caching support. The wrapper is parameterized
 * by a concrete entity type {@link E} that extends {@link CoreEntity}.
 *
 * @template E - The entity type managed by this wrapper.
 */
export default class CoreEntityWrapper<E extends CoreEntity> {
  getIns: () => E;

  propMap: ColumnPropMap<E>;

  private readonly getCache: () => ICoreCache | null;

  private ownCache?: ICoreCache | null;

  private readonly cacheOptions: CacheOptions;

  /** Counts changes, so that objects read before a change are not cached after it */
  private changes = 0;

  protected e_con: ICoreEntityHandler;

  protected className: string;

  constructor(
    con: ICoreEntityHandler,
    name: string,
    getIns: () => E,
    noCache = false,
    getCache: () => ICoreCache | null = () => con.getCache(),
    cacheOptions: CacheOptions = {},
  ) {
    CoreCache.getTtl(cacheOptions);
    this.cacheOptions = cacheOptions;
    this.e_con = con;
    this.className = name;
    this.getIns = getIns;
    this.propMap = this.genPropMap();
    this.getCache = noCache ? () => null : getCache;
  }

  /**
   * The entity cache, or null if this entity is not cached. It is read on every
   * access, so the module may get its cache after the database.
   *
   * Always null in a transaction: its changes are not valid for others yet.
   */
  get cache(): ICoreCache | null {
    return this.e_con.isInTransaction?.() ? null : this.findCache();
  }

  set cache(cache: ICoreCache | null) {
    this.ownCache = cache;
  }

  async createObject(args: E): Promise<E> {
    this.validateCreate(args);
    return this.e_con.createEntity<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      args,
    );
  }

  /** Create several objects with as few queries as possible, all or none */
  async createBulk(list: E[]): Promise<E[]> {
    list.forEach((el) => this.validateCreate(el));
    return list.length === 0
      ? []
      : this.e_con.createEntities<E>(this.getConfig(), list);
  }

  async updateObject(
    e_id: string,
    args: EUpDateProperties<E>,
  ): Promise<boolean> {
    this.validateUpdate(args);
    return this.write(
      () =>
        this.e_con.updateEntity<E>(
          {
            className: this.className,
            meta: this.propMap,
          },
          e_id,
          args,
        ),
      () => this.dropFromCache([e_id]),
    );
  }

  async updateObjectBulk(
    e_id: string[],
    args: EUpDateProperties<E>,
  ): Promise<boolean> {
    this.validateUpdate(args);
    return this.write(
      () =>
        this.e_con.updateBulkEntity<E>(
          {
            className: this.className,
            meta: this.propMap,
          },
          e_id,
          args,
        ),
      () => this.dropFromCache(e_id),
    );
  }

  /**
   * Change all objects that match
   * @param search an empty one is refused
   * @returns the number of changed objects
   */
  async updateWhere(
    search: QInterfaceSearch<E>,
    args: EUpDateProperties<E>,
  ): Promise<number> {
    this.refuseEmpty(search);
    this.validateUpdate(args);
    if (!Object.keys(args).some((key) => key !== 'e_id')) {
      throw this.e_con.lError(`No fields to update in ${this.className}`);
    }
    return this.write(
      () => this.e_con.updateWhere<E>(this.getConfig(), search, args),
      () => this.clearCache(),
    );
  }

  /**
   * Delete all objects that match
   * @param search an empty one is refused
   * @returns the number of deleted objects
   */
  async deleteWhere(search: QInterfaceSearch<E>): Promise<number> {
    this.refuseEmpty(search);
    return this.write(
      () => this.e_con.deleteWhere<E>(this.getConfig(), search),
      () => this.clearCache(),
      true,
    );
  }

  /**
   * Add to a number in one step, so that no other change gets lost. An empty field
   * counts as 0.
   * @returns the new number, or null if there is no such object
   */
  async increment(
    e_id: string,
    field: EPropertyNames<E>,
    by = 1,
  ): Promise<number | null> {
    const type = this.propMap.get(field)?.dataType;
    const isWhole = type === 'int' || type === 'long';
    if (!isWhole && type !== 'float' && type !== 'double') {
      throw this.e_con.lError(
        `${String(field)} is not a number in ${this.className}`,
      );
    }
    if (!Number.isFinite(by) || (isWhole && !Number.isSafeInteger(by))) {
      throw this.e_con.lError(`Cannot add ${by} to ${String(field)}`);
    }
    return this.write(
      () => this.e_con.incrementEntity<E>(this.getConfig(), e_id, field, by),
      () => this.dropFromCache([e_id]),
    );
  }

  /**
   * Values of a field, for the modes `in` and `notIn` of another search. The database
   * finds them within the same query.
   */
  select<F extends EPropertyNames<E> & string>(
    field: F,
    search: QInterfaceSearch<E> = {},
  ): SubQuery<E[F]> {
    if (!this.propMap.get(field)) {
      throw this.e_con.lError(`Unknown field ${field} in ${this.className}`);
    }
    return new SubQuery<E[F]>(this, field, search);
  }

  /**
   * Start a query with joins, groups and a choice of fields
   * @param alias name of this entity in the query
   */
  query<A extends string>(alias: A): CoreQuery<Record<A, E>, E> {
    return CoreQuery.from(this.e_con, this, alias);
  }

  async getObjById(id: string): Promise<E | null> {
    if (this.cache) {
      const has = await this.cache.getE<E>(this.className, id);
      if (has) {
        return has;
      }
    }
    const { changes } = this;
    const res = await this.e_con.getEntityById<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      id,
    );
    if (res) {
      await this.toCache(res, changes);
    }
    return res;
  }

  async getObjByIdBulk(id: string[]): Promise<E[]> {
    const map = new CMap<string, E>();
    if (this.cache) {
      for (const i of id) {
        const has = await this.cache.getE<E>(this.className, i);
        if (has) {
          map.set(i, has);
        }
      }
    }
    const missing = id.filter((i) => !map.has(i));
    const { changes } = this;
    const res = await this.e_con.getEntityBulkById<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      missing,
    );
    for (const r of res) {
      map.set(r.e_id, r);
      await this.toCache(r, changes);
    }
    return map.toValueArray();
  }

  /**
   * Replace the key in a field by the object it refers to, or by null
   * @param target wrapper of the entity the field refers to
   */
  async populate<F extends keyof E, Z extends CoreEntity>(
    entity: E,
    field: F,
    target: CoreEntityWrapper<Z>,
  ): Promise<PopulatedResult<E, F, Z>> {
    const [result] = await this.populateMany([entity], field, target);
    return result!;
  }

  /** The same as {@link populate} for a list, with a single query */
  async populateMany<F extends keyof E, Z extends CoreEntity>(
    entities: E[],
    field: F,
    target: CoreEntityWrapper<Z>,
  ): Promise<PopulatedResult<E, F, Z>[]> {
    const props = this.propMap.get(field);
    const relation = props ? getRelation(props) : null;
    if (!relation || !sameName(relation.table, target.getTableName())) {
      throw this.e_con.lError(
        `${String(field)} of ${this.className} does not refer to ${target.getTableName()}`,
      );
    }
    return populateFrom(entities, field, target, relation.key);
  }

  async getObjList(query?: QInterface<E>): Promise<E[]> {
    return this.e_con.getEntityList<E>({
      config: {
        className: this.className,
        meta: this.propMap,
      },
      ...query,
    });
  }

  async findObj(search: QInterfaceSearch<E>): Promise<E | null> {
    return this.e_con.findEntity<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      search,
    );
  }

  async count(search?: QInterfaceSearch<E>): Promise<number> {
    return this.e_con.countEntity<E>(
      { className: this.className, meta: this.propMap },
      search,
    );
  }

  async exists(search: QInterfaceSearch<E>): Promise<boolean> {
    const result = await this.e_con.findEntity<E>(
      { className: this.className, meta: this.propMap },
      search,
    );
    return result !== null;
  }

  /**
   * Change the object that matches, or create it.
   *
   * It is a single step, safe with several calls at the same time, if the search has
   * exactly the fields of the primary key or of a unique constraint, with the same
   * values as `data`. Otherwise it is a search followed by a change.
   */
  async upsert(search: QInterfaceSearch<E>, data: E): Promise<E> {
    if (this.isUniqueSearch(search, data)) {
      const result = await this.e_con.upsertEntity<E>(
        this.getConfig(),
        Object.keys(search) as (keyof E)[],
        data,
      );
      if (result) {
        await this.dropFromCache([result.e_id]);
        return result;
      }
    }
    const existing = await this.findObj(search);
    if (existing) {
      await this.updateObject(existing.e_id, data);
      return (await this.getObjById(existing.e_id))!;
    }
    return this.createObject(data);
  }

  async findOrCreate(
    search: QInterfaceSearch<E>,
    createData: E,
  ): Promise<FindOrCreateResult<E>> {
    const existing = await this.findObj(search);
    if (existing) {
      return { entity: existing, created: false };
    }
    const entity = await this.createObject(createData);
    return { entity, created: true };
  }

  async delete(e_id: string): Promise<boolean> {
    return this.write(
      () => this.e_con.deleteEntityById(this.className, e_id),
      () => this.dropFromCache([e_id]),
      true,
    );
  }

  async deleteBulk(e_id: string[]): Promise<boolean> {
    return this.write(
      () => this.e_con.deleteEntityBulkById(this.className, e_id),
      () => this.dropFromCache(e_id),
      true,
    );
  }

  async init(): Promise<boolean> {
    return this.e_con.initEntity(this.className, this.getIns());
  }

  getTableName(): string {
    return this.className;
  }

  getPropMap(): ColumnPropMap<E> {
    return this.propMap;
  }

  private findCache(): ICoreCache | null {
    return this.ownCache === undefined ? this.getCache() : this.ownCache;
  }

  /**
   * Run a function as soon as the current transaction is over, whether it was saved or
   * not. Without a transaction it runs right away.
   */
  async afterTransaction(fn: () => Promise<void>): Promise<void> {
    if (this.e_con.isInTransaction?.() && this.e_con.afterTransaction) {
      await this.e_con.afterTransaction(fn);
    } else {
      await fn();
    }
  }

  /** Remove all objects of this entity from the cache */
  async clearCache(): Promise<void> {
    await this.changeCache((cache) => cache.clearAllE(this.className));
  }

  /**
   * Change the database and clear the cache afterwards, also after an error: the change
   * may have been saved nevertheless.
   * @param isDelete the database may have changed other entities as well
   */
  private async write<T>(
    fn: () => Promise<T>,
    clear: () => Promise<void>,
    isDelete = false,
  ): Promise<T> {
    try {
      return await fn();
    } finally {
      await clear();
      if (isDelete) {
        await this.e_con.clearDependents?.(this.className);
      }
    }
  }

  /**
   * Put an object from the database into the cache
   * @param changes number of changes before it was read
   */
  private async toCache(entity: E, changes: number): Promise<void> {
    const { cache } = this;
    if (!cache || this.changes !== changes) {
      return;
    }
    await cache.setE<E>(this.className, entity, this.cacheOptions);
    if (this.changes !== changes) {
      await cache.deleteE(this.className, entity.e_id);
    }
  }

  private async dropFromCache(e_id: string[]): Promise<void> {
    await this.changeCache(async (cache) => {
      for (const id of e_id) {
        await cache.deleteE(this.className, id);
      }
    });
  }

  /** In a transaction the cache keeps the old state until it is over. */
  private async changeCache(
    fn: (cache: ICoreCache) => Promise<void>,
  ): Promise<void> {
    const cache = this.findCache();
    if (!cache) {
      return;
    }
    const drop = async () => {
      this.changes += 1;
      try {
        await fn(cache);
      } catch (e) {
        // The change is saved, its caller could not do anything about it
        this.e_con.error(`Cannot clear the cache of ${this.className}`, e);
      }
    };
    await this.afterTransaction(drop);
  }

  private getConfig(): EntityConfig<E> {
    return { className: this.className, meta: this.propMap };
  }

  private refuseEmpty(search: QInterfaceSearch<E>) {
    if (isEmptySearch(search)) {
      throw this.e_con.lError(
        `The search matches all objects of ${this.className}, this is not allowed here`,
      );
    }
  }

  /** The database can find the object by a constraint */
  private isUniqueSearch(search: QInterfaceSearch<E>, data: E): boolean {
    const keys = Object.keys(search);
    const isSame = keys.every((key) => {
      const value: unknown = search[key as keyof E];
      const other: unknown = data[key as keyof E];
      return value instanceof Date
        ? other instanceof Date && value.getTime() === other.getTime()
        : ['string', 'number', 'boolean'].includes(typeof value) &&
            value === other;
    });
    if (!isSame || !this.checkCreate(data).valid) {
      return false;
    }
    const [key] = keys;
    const props = key ? this.propMap.get(key as keyof E) : undefined;
    return (
      (keys.length === 1 && !!(props?.primaryKey || props?.unique)) ||
      getEntityConstraints(this.getIns()).unique.some((el) =>
        sameColumnSet(el, keys),
      )
    );
  }

  private checkCreate(args: E) {
    return EntityValidator.validateObj(this.propMap, args, false);
  }

  private validateCreate(args: E) {
    const { valid, invalidKey } = this.checkCreate(args);
    if (!valid) {
      throw this.e_con.lError(
        `validation failed for ${this.className} create\nInvalid Fields:${invalidKey.join(',')}`,
      );
    }
  }

  private validateUpdate(args: EUpDateProperties<E>) {
    const { valid, invalidKey } = EntityValidator.validateObj(
      this.propMap,
      args,
      true,
    );
    if (!valid) {
      throw this.e_con.lError(
        `validation failed for ${this.className} update\nInvalid Fields:${invalidKey.join(',')}`,
      );
    }
  }

  private genPropMap(): ColumnPropMap<E> {
    const map = new Map<keyof E, ColumnProps>();
    const ent: E = this.getIns();
    const keys = Object.keys(ent) as (keyof E)[];
    keys.forEach((key) => {
      map.set(key, getColumnMeta(ent, key) as ColumnProps);
    });
    return map;
  }
}
