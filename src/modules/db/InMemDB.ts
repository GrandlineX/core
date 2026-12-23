import CoreDBCon from '../../classes/CoreDBCon';
import {
  type ConfigType,
  type ICoreKernelModule,
  isQInterfaceSearchAdvanced,
  isQInterfaceSearchAdvancedArr,
  type QInterfaceSearch,
  type QInterfaceSearchAdvanced,
  type QueryInterface,
  type RawQuery,
  type RawQueryResult,
} from '../../lib';
import CoreEntity from '../../classes/CoreEntity';
import type { EntityConfig, EUpDateProperties, IEntity } from '../../classes';

/** Dates are compared by their time, not as objects. */
const comparable = (value: unknown): any =>
  value instanceof Date ? value.getTime() : value;

/** NULL comes last if ascending, as in PostgreSQL. */
function compare(a: unknown, b: unknown): number {
  const x = comparable(a);
  const y = comparable(b);
  const noX = x === null || x === undefined;
  const noY = y === null || y === undefined;
  if (noX || noY) {
    return Number(noX) - Number(noY);
  }
  if (x === y) {
    return 0;
  }
  return x < y ? -1 : 1;
}

/** False for NULL and for values of different types. */
const sameType = (a: unknown, b: unknown) =>
  a !== null &&
  b !== null &&
  a !== undefined &&
  typeof comparable(a) === typeof comparable(b);

function aFilter<E extends CoreEntity>(
  e: E[keyof E],
  s: QInterfaceSearchAdvanced<QInterfaceSearch<E>, keyof E>,
) {
  switch (s.mode) {
    case 'equals':
      return comparable(e) === comparable(s.value);
    case 'not':
      return comparable(e) !== comparable(s.value);
    case 'like':
      return (
        typeof e === 'string' &&
        typeof s.value === 'string' &&
        e.includes(s.value)
      );
    case 'startsWith':
      return (
        typeof e === 'string' &&
        typeof s.value === 'string' &&
        e.startsWith(s.value)
      );
    case 'endsWith':
      return (
        typeof e === 'string' &&
        typeof s.value === 'string' &&
        e.endsWith(s.value)
      );
    case 'smallerThan':
      return sameType(e, s.value) && compare(e, s.value) < 0;
    case 'greaterThan':
      return sameType(e, s.value) && compare(e, s.value) > 0;
    case 'in':
      return (
        Array.isArray(s.value) &&
        s.value.some((el) => comparable(el) === comparable(e))
      );
    case 'notIn':
      return (
        Array.isArray(s.value) &&
        !s.value.some((el) => comparable(el) === comparable(e))
      );
    case 'between': {
      if (!Array.isArray(s.value) || s.value.length < 2) {
        return false;
      }
      const [min, max] = s.value as [unknown, unknown];
      return e >= (min as E[keyof E]) && e <= (max as E[keyof E]);
    }
    case 'isNull':
      return e === null || e === undefined;
    case 'isNotNull':
      return e !== null && e !== undefined;
    default:
      return false;
  }
}

function eFilter<E extends CoreEntity>(row: E, search: QInterfaceSearch<E>) {
  const keys: (keyof E)[] = Object.keys(search) as (keyof E)[];
  let cur = true;
  for (const key of keys) {
    if (!cur) {
      return false;
    }
    const r = row[key];
    const s = search[key];
    if (isQInterfaceSearchAdvanced(s)) {
      cur = aFilter(r, s);
    } else if (isQInterfaceSearchAdvancedArr(s)) {
      cur = s.every((e) => aFilter(r, e));
    } else {
      cur = comparable(r) === comparable(s);
    }
  }
  return cur;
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

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async runScripts(...list: RawQuery[]): Promise<any[]> {
    return [];
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async queryScript<E>(query: RawQuery): Promise<RawQueryResult<E, null>> {
    return { rows: [], meta: null };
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
    const { config, limit, search, order, offset } = query;
    const table = this.e_map.get(config.className);
    if (
      !table ||
      limit === 0 ||
      (offset !== undefined && offset > table.length)
    ) {
      return [];
    }
    let out: E[];
    if (search) {
      out = (table as E[]).filter((row) => eFilter(row, search));
    } else {
      out = [...table] as E[];
    }
    if (order) {
      out.sort((a, b) => {
        for (const { key, order: direction } of order) {
          const result = compare(a[key], b[key]);
          if (result !== 0) {
            return direction === 'DESC' ? -result : result;
          }
        }
        return 0;
      });
    }
    if (!!limit && limit > 0) {
      const off = offset ?? 0;
      const end = off === 0 ? limit : limit + off;
      return out.slice(off, end);
    }
    return out;
  }

  async findEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<E | null> {
    const table = this.e_map.get(config.className);
    if (!table) {
      return null;
    }

    return (table as E[]).find((row) => eFilter(row, search)) ?? null;
  }

  async countEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search?: QInterfaceSearch<E>,
  ): Promise<number> {
    const table = this.e_map.get(config.className);
    if (!table) {
      return 0;
    }
    if (!search) {
      return table.length;
    }
    return (
      (table as E[]).reduce(
        (counter, row) => counter + (eFilter(row, search) ? 1 : 0),
        0,
      ) ?? null
    );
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
