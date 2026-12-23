import type CoreEntityWrapper from '../CoreEntityWrapper';
import { type QuerySpec, resolveQuery, type ResultColumn } from '../query';
import { columnName } from './names';
import { buildConditions, type SearchScope } from './queries';
import type { SQLDialect } from './SQLDialect';

/**
 * Build the SQL of a query. The columns of the result are named `r0`, `r1` and so on,
 * because databases treat upper case in names differently.
 */
export default function buildSelect(
  dialect: SQLDialect,
  spec: QuerySpec,
  tableOf: (wrapper: CoreEntityWrapper<any>) => string,
): { exec: string; param: unknown[]; columns: ResultColumn[] } {
  const { columns, field, column } = resolveQuery(spec);
  const param: unknown[] = [];
  // With the prefix an alias can also be a word of SQL
  const alias = (name: string) => `q_${name}`;
  const path = (name: string) => {
    const el = field(name);
    return `${alias(el.alias)}.${columnName(dialect, el.key)}`;
  };
  const source = (el: { alias: string; wrapper: CoreEntityWrapper<any> }) =>
    `${tableOf(el.wrapper)} AS ${alias(el.alias)}`;
  const expression = (el: ResultColumn) => {
    if (!el.aggregate) {
      return path(el.field!);
    }
    const { aggregate, field: name, distinct } = el.aggregate;
    const value = name === undefined ? '*' : path(name);
    return `${aggregate.toUpperCase()}(${distinct ? 'DISTINCT ' : ''}${value})`;
  };
  const conditions = (list: Record<string, any>[], scope: SearchScope) =>
    list
      .map((el) => buildConditions(dialect, el, scope, param))
      .filter(Boolean)
      .join(' AND ');

  const list = columns.map((el, i) => `${expression(el)} AS r${i}`).join(', ');
  const joins = spec.joins.map(
    (el) =>
      `${el.type === 'left' ? 'LEFT' : 'INNER'} JOIN ${source(el)} ON ${el.on
        .map((pair) => pair.map(path).join(' = '))
        .join(' AND ')}`,
  );
  const where = conditions(spec.where, {
    field: (key) => ({ column: path(key), meta: field(key).meta }),
    tableOf,
  });
  const having = conditions(spec.having, {
    field: (key) => {
      const el = column(key);
      if (!el) {
        throw new Error(`Unknown field: ${key}`);
      }
      return { column: expression(el), meta: el.meta };
    },
    tableOf,
  });
  const order = spec.order.map(({ key, order: direction }) => {
    const index = columns.findIndex(
      (el) => el.name === key || el.field === key,
    );
    return index >= 0
      ? dialect.sortBy(`r${index}`, direction, !!columns[index]!.meta.canBeNull)
      : dialect.sortBy(path(key), direction, !!field(key).meta.canBeNull);
  });
  const exec = [
    `SELECT ${spec.distinct ? 'DISTINCT ' : ''}${list}`,
    `FROM ${source(spec.base)}`,
    ...joins,
    where && `WHERE ${where}`,
    spec.group.length > 0 && `GROUP BY ${spec.group.map(path).join(', ')}`,
    having && `HAVING ${having}`,
    order.length > 0 && `ORDER BY ${order.join(', ')}`,
    dialect.range(spec.limit, spec.offset),
  ]
    .filter(Boolean)
    .join(' ');
  return { exec, param, columns };
}
