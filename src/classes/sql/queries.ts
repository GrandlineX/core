import {
  isQInterfaceSearchAdvanced,
  isQInterfaceSearchAdvancedArr,
  type QInterfaceSearch,
  type QInterfaceSearchAdvanced,
} from '../../lib';
import type {
  ColumnProps,
  EntityConfig,
  EOrderBy,
  EUpDateProperties,
  IEntity,
} from '../annotation';
import type { SQLDialect } from './SQLDialect';

type AddValue = (value: unknown) => string;

function buildCondition(
  key: string,
  search: QInterfaceSearchAdvanced<any, any>,
  add: AddValue,
): string {
  switch (search.mode) {
    case 'equals':
      return search.value === null
        ? `${key} IS NULL`
        : `${key} = ${add(search.value)}`;
    case 'not':
      return search.value === null
        ? `${key} IS NOT NULL`
        : `${key} != ${add(search.value)}`;
    case 'like':
      return `LOWER(${key}) LIKE '%' || LOWER(${add(search.value)}) || '%'`;
    case 'startsWith':
      return `LOWER(${key}) LIKE LOWER(${add(search.value)}) || '%'`;
    case 'endsWith':
      return `LOWER(${key}) LIKE '%' || LOWER(${add(search.value)})`;
    case 'smallerThan':
      return `${key} < ${add(search.value)}`;
    case 'greaterThan':
      return `${key} > ${add(search.value)}`;
    case 'in':
      return search.value.length === 0
        ? '1 = 0'
        : `${key} IN (${search.value.map(add).join(', ')})`;
    case 'notIn':
      return search.value.length === 0
        ? '1 = 1'
        : `${key} NOT IN (${search.value.map(add).join(', ')})`;
    case 'between': {
      const { value } = search;
      if (!Array.isArray(value) || value.length !== 2) {
        throw new Error(
          `Unknown parameter: ${JSON.stringify(value)} for between`,
        );
      }
      return `${key} BETWEEN ${add(value[0])} AND ${add(value[1])}`;
    }
    case 'isNull':
      return `${key} IS NULL`;
    case 'isNotNull':
      return `${key} IS NOT NULL`;
    default:
      throw new Error(`Unknown mode: ${(search as any).mode}`);
  }
}

function getMeta<E>(config: EntityConfig<E>, key: keyof E): ColumnProps {
  const meta = config.meta.get(key);
  if (!meta) {
    throw new Error(`Unknown field ${String(key)} in ${config.className}`);
  }
  return meta;
}

/**
 * Build the `WHERE` of a search, or an empty text if it has no conditions
 * @param param the values are added to this list
 */
export function buildSearch<E extends IEntity>(
  dialect: SQLDialect,
  config: EntityConfig<E>,
  search: QInterfaceSearch<E>,
  param: unknown[],
): string {
  const filter = (Object.keys(search) as (keyof E)[]).flatMap((key) => {
    const meta = getMeta(config, key);
    const add: AddValue = (value) =>
      dialect.placeholder(param.push(dialect.toDb(meta, value)));
    const field = search[key];
    if (isQInterfaceSearchAdvanced(field)) {
      return [buildCondition(String(key), field, add)];
    }
    if (isQInterfaceSearchAdvancedArr(field)) {
      return field.map((el) => buildCondition(String(key), el, add));
    }
    return [buildCondition(String(key), { mode: 'equals', value: field }, add)];
  });
  return filter.length > 0 ? ` WHERE ${filter.join(' AND ')}` : '';
}

/**
 * Build the `ORDER BY` of a list, or an empty text without an order. The values often
 * come from a request, so only fields of the entity are accepted.
 */
export function buildOrder<E extends IEntity>(
  config: EntityConfig<E>,
  order: EOrderBy<E> = [],
): string {
  const list = order.map(({ key, order: direction }) => {
    getMeta(config, key);
    const upper = String(direction).toUpperCase();
    if (upper !== 'ASC' && upper !== 'DESC') {
      throw new Error(`Invalid order: ${direction}`);
    }
    return `${String(key)} ${upper}`;
  });
  return list.length > 0 ? `ORDER BY ${list.join(', ')}` : '';
}

/**
 * Check a `limit` or `offset`, a text with a whole number is accepted as well
 */
export function toWholeNumber(
  name: string,
  value: unknown,
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const number =
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isSafeInteger(number)) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return number as number;
}

/**
 * Split an entity into its columns, placeholders and parameters
 * @param update leave out the primary key, and return `column=placeholder`
 */
export function entityToRow<E extends IEntity>(
  dialect: SQLDialect,
  config: EntityConfig<E>,
  entity: E | EUpDateProperties<E>,
  update = false,
): [(keyof E)[], string[], unknown[]] {
  const keys: (keyof E)[] = [];
  const values: string[] = [];
  const param: unknown[] = [];
  (Object.keys(entity) as (keyof E)[]).forEach((key) => {
    const meta = getMeta(config, key);
    if (meta.primaryKey && update) {
      return;
    }
    const value = dialect.toDb(meta, (entity as E)[key]);
    const placeholder = dialect.placeholder(param.push(value));
    keys.push(key);
    values.push(update ? `${String(key)}=${placeholder}` : placeholder);
  });
  return [keys, values, param];
}

/** Convert the columns of a row to the fields of an entity */
export function rowToEntity<E extends IEntity>(
  dialect: SQLDialect,
  config: EntityConfig<E>,
  row: any,
): E {
  const entity = { ...row };
  config.meta.forEach((meta, key) => {
    // PostgreSQL returns the names of columns in lower case
    const name = String(key);
    const column = name in row ? name : name.toLowerCase();
    if (column in row) {
      delete entity[column];
      entity[name] = dialect.fromDb(meta, row[column]);
    }
  });
  return entity;
}
