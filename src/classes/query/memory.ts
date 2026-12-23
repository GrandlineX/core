import {
  isQInterfaceSearchAdvanced,
  isQInterfaceSearchAdvancedArr,
  type QInterfaceSearchAdvanced,
} from '../../lib';
import type CoreEntityWrapper from '../CoreEntityWrapper';
import type { EntityConfig, SortBy } from '../annotation';
import { type ResultColumn, resolveQuery } from './resolve';
import { getAlternatives } from './values';
import SubQuery from './SubQuery';
import type { Aggregate, QuerySpec } from './types';

/** All objects of an entity */
export type RowsOf = (wrapper: CoreEntityWrapper<any>) => any[];

type GetValue = (key: string) => unknown;

const isNull = (value: unknown) => value === null || value === undefined;

/** Dates are compared by their time, not as objects. */
const comparable = (value: unknown): any => {
  if (value instanceof Date) {
    return value.getTime();
  }
  return value ?? null;
};

/** NULL comes last if ascending, as in PostgreSQL. */
function compare(a: unknown, b: unknown): number {
  if (isNull(a) || isNull(b)) {
    return Number(isNull(a)) - Number(isNull(b));
  }
  const x = comparable(a);
  const y = comparable(b);
  if (x === y) {
    return 0;
  }
  return x < y ? -1 : 1;
}

/** As in SQL, a comparison with NULL is never true */
const isSame = (a: unknown, b: unknown) =>
  !isNull(a) && !isNull(b) && comparable(a) === comparable(b);

/** Compare two values, or null if one is missing or they have different types */
function difference(a: unknown, b: unknown): number | null {
  if (isNull(a) || isNull(b) || typeof comparable(a) !== typeof comparable(b)) {
    return null;
  }
  return compare(a, b);
}

function text(
  a: unknown,
  b: unknown,
  test: (value: string, part: string) => boolean,
): boolean {
  return (
    typeof a === 'string' &&
    typeof b === 'string' &&
    test(a.toLowerCase(), b.toLowerCase())
  );
}

function matchCondition(
  value: unknown,
  search: QInterfaceSearchAdvanced<any, any>,
  rowsOf: RowsOf,
): boolean {
  const diff = (other: unknown, test: (result: number) => boolean) => {
    const result = difference(value, other);
    return result !== null && test(result);
  };
  switch (search.mode) {
    case 'equals':
      return search.value === null
        ? isNull(value)
        : isSame(value, search.value);
    case 'not':
      return search.value === null
        ? !isNull(value)
        : !isNull(value) && !isSame(value, search.value);
    case 'like':
      return text(value, search.value, (a, b) => a.includes(b));
    case 'startsWith':
      return text(value, search.value, (a, b) => a.startsWith(b));
    case 'endsWith':
      return text(value, search.value, (a, b) => a.endsWith(b));
    case 'smallerThan':
      return diff(search.value, (el) => el < 0);
    case 'greaterThan':
      return diff(search.value, (el) => el > 0);
    case 'smallerOrEqual':
      return diff(search.value, (el) => el <= 0);
    case 'greaterOrEqual':
      return diff(search.value, (el) => el >= 0);
    case 'in':
    case 'notIn': {
      const { value: list, mode } = search;
      const isSub = list instanceof SubQuery;
      const values: unknown[] = isSub
        ? // eslint-disable-next-line @typescript-eslint/no-use-before-define
          filterRows(
            rowsOf(list.wrapper),
            {
              className: list.wrapper.getTableName(),
              meta: list.wrapper.propMap,
            },
            list.search,
            rowsOf,
          ).map((row) => row[list.field])
        : list;
      if (!Array.isArray(values)) {
        throw new Error(
          `Unknown parameter: ${JSON.stringify(values)} for ${mode}`,
        );
      }
      const found = values.some((el) => isSame(el, value));
      if (mode === 'in') {
        return found;
      }
      // A list with values never finds NULL, as in SQL
      return !found && (isSub || values.length === 0 || !isNull(value));
    }
    case 'between': {
      const { value: range } = search;
      if (!Array.isArray(range) || range.length !== 2) {
        throw new Error(
          `Unknown parameter: ${JSON.stringify(range)} for between`,
        );
      }
      return diff(range[0], (el) => el >= 0) && diff(range[1], (el) => el <= 0);
    }
    case 'isNull':
      return isNull(value);
    case 'isNotNull':
      return !isNull(value);
    default:
      throw new Error(`Unknown mode: ${(search as any).mode}`);
  }
}

function matches(
  get: GetValue,
  search: Record<string, any>,
  rowsOf: RowsOf,
): boolean {
  return Object.entries(search).every(([key, condition]) => {
    if (key === '$or') {
      return getAlternatives(condition).some((el) => matches(get, el, rowsOf));
    }
    const value = get(key);
    if (isQInterfaceSearchAdvanced<any, any>(condition)) {
      return matchCondition(value, condition, rowsOf);
    }
    if (isQInterfaceSearchAdvancedArr<any, any>(condition)) {
      return condition.every((el) => matchCondition(value, el, rowsOf));
    }
    return matchCondition(value, { mode: 'equals', value: condition }, rowsOf);
  });
}

/** Filter the objects of an entity */
export function filterRows<E>(
  rows: E[],
  config: EntityConfig<any>,
  search: Record<string, any> | undefined,
  rowsOf: RowsOf,
): E[] {
  if (!search) {
    return [...rows];
  }
  const check = (el: Record<string, any>) =>
    Object.entries(el).forEach(([key, value]) => {
      if (key === '$or') {
        getAlternatives(value).forEach(check);
      } else if (!config.meta.get(key)) {
        throw new Error(`Unknown field ${key} in ${config.className}`);
      }
    });
  check(search);
  return rows.filter((row: any) => matches((key) => row[key], search, rowsOf));
}

/** Sort a list by several values */
export function sortRows<T>(
  rows: T[],
  order: { get: (row: T) => unknown; order: SortBy }[],
): T[] {
  return [...rows].sort((a, b) => {
    for (const { get, order: direction } of order) {
      const result = compare(get(a), get(b));
      if (result !== 0) {
        return direction === 'DESC' ? -result : result;
      }
    }
    return 0;
  });
}

/** The objects of a row by their alias, null without a match */
type Scope = Record<string, any>;

function read(scope: Scope, name: string): unknown {
  const [alias, key] = name.split('.');
  return scope[alias!]?.[key!] ?? null;
}

function calculate(
  { aggregate, field, distinct }: Aggregate,
  rows: Scope[],
): unknown {
  if (field === undefined) {
    return rows.length;
  }
  const values = rows
    .map((row) => read(row, field))
    .filter((el) => !isNull(el));
  if (aggregate === 'count') {
    return distinct ? new Set(values.map(comparable)).size : values.length;
  }
  if (values.length === 0) {
    return null;
  }
  const sum = () => values.reduce<number>((a, b) => a + Number(b), 0);
  switch (aggregate) {
    case 'sum':
      return sum();
    case 'avg':
      return sum() / values.length;
    default: {
      const sorted = [...values].sort(compare);
      return aggregate === 'min' ? sorted[0] : sorted[sorted.length - 1];
    }
  }
}

const keyOf = (values: unknown[]) =>
  JSON.stringify(values.map((el) => [typeof comparable(el), comparable(el)]));

function join(spec: QuerySpec, rowsOf: RowsOf): Scope[] {
  let rows: Scope[] = rowsOf(spec.base.wrapper).map((el) => ({
    [spec.base.alias]: el,
  }));
  spec.joins.forEach(({ alias, wrapper, on, type }) => {
    const own = (pair: [string, string]) =>
      pair.find((el) => el.startsWith(`${alias}.`))!;
    const other = (pair: [string, string]) =>
      pair[0] === own(pair) ? pair[1] : pair[0];
    const index = new Map<string, any[]>();
    rowsOf(wrapper).forEach((el) => {
      const values = on.map((pair) => read({ [alias]: el }, own(pair)));
      if (!values.some(isNull)) {
        const key = keyOf(values);
        index.set(key, [...(index.get(key) ?? []), el]);
      }
    });
    rows = rows.flatMap((row) => {
      const key = keyOf(on.map((pair) => read(row, other(pair))));
      const found = index.get(key) ?? [];
      if (found.length === 0) {
        return type === 'left' ? [{ ...row, [alias]: null }] : [];
      }
      return found.map((el) => ({ ...row, [alias]: el }));
    });
  });
  return rows;
}

/** Run a query over lists in memory */
export function runInMemory(spec: QuerySpec, rowsOf: RowsOf): any[] {
  const { columns, field, column, grouped } = resolveQuery(spec);
  const checkFields = (search: Record<string, any>, check: GetValue) =>
    Object.entries(search).forEach(([key, value]) => {
      if (key === '$or') {
        getAlternatives(value).forEach((el) => checkFields(el, check));
      } else {
        check(key);
      }
    });
  spec.where.forEach((el) => checkFields(el, field));
  spec.having.forEach((el) =>
    checkFields(el, (key) => {
      if (!column(key)) {
        throw new Error(`Unknown field: ${key}`);
      }
    }),
  );

  const scopes = join(spec, rowsOf).filter((row) =>
    spec.where.every((search) =>
      matches((key) => read(row, key), search, rowsOf),
    ),
  );
  const groups = new Map<string, Scope[]>();
  if (grouped) {
    scopes.forEach((row) => {
      const key = keyOf(spec.group.map((el) => read(row, el)));
      const list = groups.get(key) ?? [];
      list.push(row);
      groups.set(key, list);
    });
    // Without fields there is always one group, also without rows
    if (spec.group.length === 0 && groups.size === 0) {
      groups.set('', []);
    }
  } else {
    scopes.forEach((row, i) => groups.set(String(i), [row]));
  }

  const toValue = (el: ResultColumn, rows: Scope[]) =>
    el.aggregate ? calculate(el.aggregate, rows) : read(rows[0]!, el.field!);
  let result = [...groups.values()].map((rows) => ({
    scope: rows[0] ?? {},
    row: Object.fromEntries(columns.map((el) => [el.name, toValue(el, rows)])),
  }));
  result = result.filter(({ row }) =>
    spec.having.every((search) => matches((key) => row[key], search, rowsOf)),
  );
  if (spec.distinct) {
    const seen = new Set<string>();
    result = result.filter(({ row }) => {
      const key = keyOf(Object.values(row));
      const isNew = !seen.has(key);
      seen.add(key);
      return isNew;
    });
  }
  const start = spec.offset ?? 0;
  return sortRows(
    result,
    spec.order.map(({ key, order }) => ({
      order,
      get: ({ row, scope }) => (column(key) ? row[key] : read(scope, key)),
    })),
  )
    .slice(start, spec.limit === undefined ? undefined : start + spec.limit)
    .map((el) => el.row);
}
