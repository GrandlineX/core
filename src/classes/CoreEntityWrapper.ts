import CoreEntity from './CoreEntity';
import type {
  FindOrCreateResult,
  ICoreCache,
  ICoreEntityHandler,
  QInterface,
  QInterfaceSearch,
} from '../lib';
import {
  type ColumnPropMap,
  type ColumnProps,
  type EUpDateProperties,
  getColumnMeta,
} from './annotation';
import { EntityValidator } from '../utils';
import CMap from './CoreMap';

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

  protected e_con: ICoreEntityHandler;

  protected className: string;

  constructor(
    con: ICoreEntityHandler,
    name: string,
    getIns: () => E,
    noCache = false,
    getCache: () => ICoreCache | null = () => con.getCache(),
  ) {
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
    const { valid, invalidKey } = EntityValidator.validateObj(
      this.propMap,
      args,
      false,
    );
    if (!valid) {
      throw this.e_con.lError(
        `validation failed for ${this.className} create\nInvalid Fields:${invalidKey.join(',')}`,
      );
    }
    return this.e_con.createEntity<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      args,
    );
  }

  async updateObject(
    e_id: string,
    args: EUpDateProperties<E>,
  ): Promise<boolean> {
    this.validateUpdate(args);
    await this.dropFromCache([e_id]);

    return this.e_con.updateEntity<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      e_id,
      args,
    );
  }

  async updateObjectBulk(
    e_id: string[],
    args: EUpDateProperties<E>,
  ): Promise<boolean> {
    this.validateUpdate(args);
    await this.dropFromCache(e_id);

    return this.e_con.updateBulkEntity<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      e_id,
      args,
    );
  }

  async getObjById(id: string): Promise<E | null> {
    if (this.cache) {
      const has = await this.cache.getE<E>(this.className, id);
      if (has) {
        return has;
      }
    }
    const res = await this.e_con.getEntityById<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      id,
    );
    if (res && this.cache) {
      await this.cache.setE<E>(this.className, res);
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
    const res = await this.e_con.getEntityBulkById<E>(
      {
        className: this.className,
        meta: this.propMap,
      },
      missing,
    );
    for (const r of res) {
      map.set(r.e_id, r);
      if (this.cache) {
        await this.cache.setE<E>(this.className, r);
      }
    }
    return map.toValueArray();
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

  async upsert(search: QInterfaceSearch<E>, data: E): Promise<E> {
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
    await this.dropFromCache([e_id]);
    const result = await this.e_con.deleteEntityById(this.className, e_id);
    await this.e_con.clearDependents?.(this.className);
    return result;
  }

  async deleteBulk(e_id: string[]): Promise<boolean> {
    await this.dropFromCache(e_id);
    const result = await this.e_con.deleteEntityBulkById(this.className, e_id);
    await this.e_con.clearDependents?.(this.className);
    return result;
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

  /** Remove all objects of this entity from the cache */
  async clearCache(): Promise<void> {
    await this.changeCache((cache) => cache.clearAllE(this.className));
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
    const drop = () => fn(cache);
    if (this.e_con.isInTransaction?.() && this.e_con.afterTransaction) {
      await this.e_con.afterTransaction(drop);
    } else {
      await drop();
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
