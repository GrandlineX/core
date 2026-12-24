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
import type CoreEntityWrapper from '../CoreEntityWrapper';
import { getAlternatives, SubQuery } from '../query';
import { columnName } from './names';
import type { SQLDialect } from './SQLDialect';

type AddValue = (value: unknown) => string;

/** Where the fields of a search are found */
export interface SearchScope {
  /** Column and properties of a field. Throws if it does not exist. */
  field(key: string): { column: string; meta: ColumnProps };

  /** Table of an entity with its schema, needed for a {@link SubQuery} */
  tableOf?(wrapper: CoreEntityWrapper<any>): string;

  /** Number of queries around this one */
  depth?: number;
}

function buildList(
  column: string,
  mode: 'in' | 'notIn',
  list: unknown,
  add: AddValue,
): string {
  if (!Array.isArray(list)) {
    throw new Error(`Unknown parameter: ${JSON.stringify(list)} for ${mode}`);
  }
  // With a NULL in the list NOT IN would find nothing
  const values = list.filter((el) => el !== null && el !== undefined);
  if (values.length === 0) {
    if (mode === 'in') {
      return '1 = 0';
    }
    return list.length === 0 ? '1 = 1' : `${column} IS NOT NULL`;
  }
  return `${column} ${mode === 'in' ? 'IN' : 'NOT IN'} (${values.map(add).join(', ')})`;
}

/** `%` and `_` in the text are no wildcards. A backslash has a special meaning in some databases. */
function escapeLike(value: unknown): unknown {
  return typeof value === 'string' ? value.replace(/[!%_]/g, '!$&') : value;
}

function buildCondition(
  key: string,
  search: QInterfaceSearchAdvanced<any, any>,
  add: AddValue,
  addSubQuery: (query: SubQuery, mode: 'in' | 'notIn') => string,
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
      return `LOWER(${key}) LIKE '%' || LOWER(${add(escapeLike(search.value))}) || '%' ESCAPE '!'`;
    case 'startsWith':
      return `LOWER(${key}) LIKE LOWER(${add(escapeLike(search.value))}) || '%' ESCAPE '!'`;
    case 'endsWith':
      return `LOWER(${key}) LIKE '%' || LOWER(${add(escapeLike(search.value))}) ESCAPE '!'`;
    case 'smallerThan':
      return `${key} < ${add(search.value)}`;
    case 'greaterThan':
      return `${key} > ${add(search.value)}`;
    case 'smallerOrEqual':
      return `${key} <= ${add(search.value)}`;
    case 'greaterOrEqual':
      return `${key} >= ${add(search.value)}`;
    case 'in':
    case 'notIn':
      return search.value instanceof SubQuery
        ? addSubQuery(search.value, search.mode)
        : buildList(key, search.mode, search.value, add);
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
 * Build the conditions of a search, or an empty text if it has none
 * @param param the values are added to this list
 */
export function buildConditions(
  dialect: SQLDialect,
  search: Record<string, any>,
  scope: SearchScope,
  param: unknown[],
): string {
  const addSubQuery = (
    column: string,
    { wrapper, field, search: inner }: SubQuery,
    mode: 'in' | 'notIn',
  ) => {
    if (!scope.tableOf) {
      throw new Error('A query for the values is not supported here');
    }
    const depth = (scope.depth ?? 0) + 1;
    const alias = `sub_${depth}`;
    const config = { className: wrapper.getTableName(), meta: wrapper.propMap };
    const source: SearchScope = {
      field: (key) => ({
        column: `${alias}.${columnName(dialect, key)}`,
        meta: getMeta(config, key),
      }),
      tableOf: scope.tableOf,
      depth,
    };
    const { column: value } = source.field(field);
    const from = `FROM ${scope.tableOf(wrapper)} AS ${alias}`;
    const where = buildConditions(dialect, inner, source, param);
    if (mode === 'in') {
      return `${column} IN (SELECT ${value} ${from}${where && ` WHERE ${where}`})`;
    }
    // NOT IN would find nothing if one of the values is NULL
    return `NOT EXISTS (SELECT 1 ${from} WHERE ${value} = ${column}${where && ` AND ${where}`})`;
  };

  return Object.keys(search)
    .flatMap((key) => {
      const value = search[key];
      if (key === '$or') {
        const list = getAlternatives(value).map(
          (el) => buildConditions(dialect, el, scope, param) || '1 = 1',
        );
        return [`(${list.map((el) => `(${el})`).join(' OR ') || '1 = 0'})`];
      }
      const { column, meta } = scope.field(key);
      const add: AddValue = (el) =>
        dialect.placeholder(param.push(dialect.toDb(meta, el)));
      const build = (el: QInterfaceSearchAdvanced<any, any>) =>
        buildCondition(column, el, add, (query, mode) =>
          addSubQuery(column, query, mode),
        );
      if (isQInterfaceSearchAdvanced<any, any>(value)) {
        return [build(value)];
      }
      if (isQInterfaceSearchAdvancedArr<any, any>(value)) {
        return value.map(build);
      }
      return [build({ mode: 'equals', value })];
    })
    .join(' AND ');
}

/**
 * Build the `WHERE` of a search, or an empty text if it has no conditions
 * @param param the values are added to this list
 * @param source the table with its schema, needed for a {@link SubQuery}
 */
export function buildSearch<E extends IEntity>(
  dialect: SQLDialect,
  config: EntityConfig<E>,
  search: QInterfaceSearch<E>,
  param: unknown[],
  source?: { table: string; tableOf: SearchScope['tableOf'] },
): string {
  const where = buildConditions(
    dialect,
    search,
    {
      field: (key) => ({
        column: `${source ? `${source.table}.` : ''}${columnName(dialect, key)}`,
        meta: getMeta(config, key as keyof E),
      }),
      tableOf: source?.tableOf,
    },
    param,
  );
  return where && ` WHERE ${where}`;
}

/**
 * Build the `ORDER BY` of a list, or an empty text without an order. The values often
 * come from a request, so only fields of the entity are accepted.
 */
export function buildOrder<E extends IEntity>(
  dialect: SQLDialect,
  config: EntityConfig<E>,
  order: EOrderBy<E> = [],
): string {
  const list = order.map(({ key, order: direction }) => {
    const { canBeNull } = getMeta(config, key);
    const upper = String(direction).toUpperCase();
    if (upper !== 'ASC' && upper !== 'DESC') {
      throw new Error(`Invalid order: ${direction}`);
    }
    return dialect.sortBy(columnName(dialect, String(key)), upper, !!canBeNull);
  });
  return list.length > 0 ? `ORDER BY ${list.join(', ')}` : '';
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
    values.push(
      update
        ? `${columnName(dialect, String(key))}=${placeholder}`
        : placeholder,
    );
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
