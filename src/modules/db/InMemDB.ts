import CoreDBCon from '../../classes/CoreDBCon';
import type {
  EntityOptions,
  ConfigType,
  ICoreKernelModule,
  QInterfaceSearch,
  QueryInterface,
  RawQuery,
  RawQueryResult,
} from '../../lib';
import CoreEntity from '../../classes/CoreEntity';
import type CoreEntityWrapper from '../../classes/CoreEntityWrapper';
import type { EntityConfig, EUpDateProperties, IEntity } from '../../classes';
import { type QuerySpec, toWholeNumber } from '../../classes/query';
import { filterRows, runInMemory, sortRows } from '../../classes/query/memory';

/** The databases of all entities, a query can use those of several modules */
const owners = new WeakMap<CoreEntityWrapper<any>, Map<string, CoreEntity[]>>();

function rowsOf(wrapper: CoreEntityWrapper<any>): CoreEntity[] {
  const rows = owners.get(wrapper)?.get(wrapper.getTableName());
  if (!rows) {
    throw new Error(
      `The entity ${wrapper.getTableName()} belongs to another database, or its module has not started yet`,
    );
  }
  return rows;
}

/**
 * In-memory implementation of {@link CoreDBCon}.
 * This class stores all configuration values and entities in JavaScript Maps,
 * making it suitable for testing or scenarios where persistence is not required.
 */
export default class InMemDB extends CoreDBCon<Map<string, CoreEntity[]>> {
  map: Map<string, ConfigType>;

  e_map: Map<string, CoreEntity[]>;

  constructor(module: ICoreKernelModule<any, any, any, any, any>) {
    super('0', 'main', module);
    this.map = new Map<string, ConfigType>();
    this.e_map = new Map<string, CoreEntity[]>();
  }

  async configExist(key: string): Promise<boolean> {
    return this.map.has(key);
  }

  async connect(): Promise<boolean> {
    this.setConnected();
    this.setNew(true);
    return true;
  }

  async disconnect(): Promise<boolean> {
    return true;
  }

  registerEntity<E extends CoreEntity>(
    ent: E,
    options: EntityOptions | boolean = {},
  ): CoreEntityWrapper<E> {
    const wrapper = super.registerEntity(ent, options);
    owners.set(wrapper, this.e_map);
    return wrapper;
  }

  /** There is no SQL here */
  async runScripts(...list: RawQuery[]): Promise<any[]> {
    if (list.length === 0) {
      return [];
    }
    throw this.lError('InMemDB does not support SQL');
  }

  /** There is no SQL here */
  async queryScript<E>(): Promise<RawQueryResult<E, null>> {
    throw this.lError('InMemDB does not support SQL');
  }

  async upsertEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    unique: (keyof E)[],
    entity: E,
  ): Promise<E | null> {
    const search = Object.fromEntries(unique.map((key) => [key, entity[key]]));
    const [existing] = this.find(config, search as QInterfaceSearch<E>);
    if (!existing) {
      return this.createEntity(config, entity);
    }
    config.meta.forEach((meta, key) => {
      const isEmptySerial =
        meta?.dataType === 'serial' && (entity[key] ?? null) === null;
      if (key in entity && !meta?.primaryKey && !isEmptySerial) {
        existing[key] = entity[key];
      }
    });
    return existing;
  }

  async incrementEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    field: keyof E,
    by: number,
  ): Promise<number | null> {
    const row = this.e_map
      .get(config.className)
      ?.find((el) => el.e_id === e_id);
    if (!row) {
      return null;
    }
    const target = row as unknown as Record<keyof E, unknown>;
    const value = Number(target[field] ?? 0) + by;
    target[field] = value;
    return value;
  }

  async runQuery(spec: QuerySpec): Promise<any[]> {
    return runInMemory(spec, rowsOf);
  }

  async countQuery(spec: QuerySpec): Promise<number> {
    return runInMemory(spec, rowsOf).length;
  }

  async getConfig(key: string): Promise<ConfigType | undefined> {
    return this.map.get(key);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async initEntity<E extends CoreEntity>(className: string): Promise<boolean> {
    this.e_map.set(className, []);
    return true;
  }

  async getEntityById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
  ): Promise<E | null> {
    const table = this.e_map.get(config.className);
    if (!table) {
      return null;
    }
    const temp = table.find((el) => el.e_id === e_id);
    if (!temp) {
      return null;
    }
    return temp as E;
  }

  async getEntityBulkById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string[],
  ): Promise<E[]> {
    const table = this.e_map.get(config.className);
    if (!table) {
      return [];
    }
    const temp = table.filter((el) => e_id.includes(el.e_id));
    return temp as E[];
  }

  async createEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    entity: E,
  ): Promise<E> {
    const clone = entity;
    const table = this.e_map.get(config.className);
    if (!table) {
      throw this.lError('Cant create Entity');
    }
    config.meta.forEach((meta, key) => {
      if (meta?.dataType === 'serial' && (clone[key] ?? null) === null) {
        const numbers = (table as E[]).map((el) => Number(el[key]) || 0);
        (clone as any)[key] = Math.max(0, ...numbers) + 1;
      }
    });
    table.push(clone);
    return clone;
  }

  async deleteEntityById(className: string, e_id: string): Promise<boolean> {
    const table = this.e_map.get(className);
    if (!table) {
      return false;
    }
    const temp = table.filter((el) => el.e_id !== e_id);
    this.e_map.set(className, temp);
    return true;
  }

  async deleteEntityBulkById(
    className: string,
    e_id: string[],
  ): Promise<boolean> {
    const table = this.e_map.get(className);
    if (!table) {
      return false;
    }
    const temp = table.filter((el) => !e_id.includes(el.e_id));
    this.e_map.set(className, temp);
    return true;
  }

  async updateEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    const table = this.e_map.get(config.className);
    if (!table) {
      return false;
    }
    const target: any = table.find((el) => {
      return el.e_id === e_id;
    });

    if (!target) {
      return false;
    }
    const keys = Object.keys(entity) as (keyof EUpDateProperties<E>)[];
    for (const key of keys) {
      target[key] = entity[key];
    }

    return true;
  }

  async updateBulkEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    return (
      await Promise.all(
        e_id.map((e) => this.updateEntity<E>(config, e, entity)),
      )
    ).every((el) => el);
  }

  async getEntityList<E extends CoreEntity>(
    query: QueryInterface<E>,
  ): Promise<E[]> {
    const { config, search, order = [] } = query;
    const limit = toWholeNumber('limit', query.limit);
    const offset = toWholeNumber('offset', query.offset) ?? 0;
    if (limit === 0) {
      return [];
    }
    const sorted = sortRows(
      this.find(config, search),
      order.map(({ key, order: direction }) => {
        if (!config.meta.get(key)) {
          throw new Error(
            `Unknown field ${String(key)} in ${config.className}`,
          );
        }
        const upper = String(direction).toUpperCase();
        if (upper !== 'ASC' && upper !== 'DESC') {
          throw new Error(`Invalid order: ${direction}`);
        }
        return { get: (row: E) => row[key], order: upper };
      }),
    );
    return sorted.slice(
      offset,
      limit !== undefined && limit > 0 ? offset + limit : undefined,
    );
  }

  async findEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<E | null> {
    return this.find(config, search)[0] ?? null;
  }

  async countEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search?: QInterfaceSearch<E>,
  ): Promise<number> {
    return this.find(config, search).length;
  }

  private find<E extends IEntity>(
    config: EntityConfig<E>,
    search?: QInterfaceSearch<E>,
  ): E[] {
    const table = (this.e_map.get(config.className) ?? []) as unknown as E[];
    return filterRows(table, config, search, rowsOf);
  }

  getRawDBObject(): any {
    return {
      e_map: this.e_map,
      map: this.map,
    };
  }

  async initNewDB(): Promise<void> {
    await this.setConfig('dbversion', this.dbVersion);
  }

  async removeConfig(key: string): Promise<void> {
    this.map.delete(key);
  }

  async setConfig(key: string, value: string): Promise<boolean> {
    this.map.set(key, {
      c_value: value,
      c_key: key,
    });
    return true;
  }
}
