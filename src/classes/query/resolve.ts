import type { ColumnProps, DataType } from '../annotation';
import type { Aggregate, QuerySource, QuerySpec } from './types';

const numbers: DataType[] = ['int', 'long', 'float', 'double', 'serial'];
const withoutOrder: DataType[] = ['json', 'blob', 'boolean'];

/** A column of the result */
export interface ResultColumn {
  name: string;
  field?: string;
  aggregate?: Aggregate;
  /** Type of the value */
  meta: ColumnProps;
}

export interface ResolvedQuery {
  columns: ResultColumn[];
  /** Properties of a field with its alias. Throws if it does not exist. */
  field(name: string): { alias: string; key: string; meta: ColumnProps };
  /** Column of the result with this name */
  column(name: string): ResultColumn | undefined;
  grouped: boolean;
}

export const isAggregate = (value: unknown): value is Aggregate =>
  typeof value === 'object' && value !== null && 'aggregate' in value;

/** Type of the value of an aggregate */
function aggregateMeta(
  { aggregate, field }: Aggregate,
  find: (name: string) => ColumnProps,
): ColumnProps {
  if (aggregate === 'count') {
    if (field !== undefined) {
      find(field);
    }
    return { dataType: 'long' };
  }
  const { dataType } = find(field!);
  if (aggregate === 'sum' || aggregate === 'avg') {
    if (!numbers.includes(dataType)) {
      throw new Error(`Cannot use ${aggregate} with ${field}, it is no number`);
    }
    const isWhole = !['float', 'double'].includes(dataType);
    return {
      dataType: aggregate === 'sum' && isWhole ? 'long' : 'double',
      canBeNull: true,
    };
  }
  if (aggregate !== 'min' && aggregate !== 'max') {
    throw new Error(`Unknown aggregate: ${aggregate}`);
  }
  if (withoutOrder.includes(dataType)) {
    throw new Error(`Cannot use ${aggregate} with ${field}, it has no order`);
  }
  return { dataType, canBeNull: true };
}

/**
 * Check a query and find its fields. The rules are the same for all databases, some
 * of them would accept more.
 */
export function resolveQuery(spec: QuerySpec): ResolvedQuery {
  const sources = new Map<string, QuerySource & { optional: boolean }>();
  [spec.base, ...spec.joins].forEach((el) => {
    if (!/^[A-Za-z_]\w*$/.test(el.alias)) {
      throw new Error(`Invalid alias: ${el.alias}`);
    }
    if (
      [...sources.keys()].some(
        (other) => other.toLowerCase() === el.alias.toLowerCase(),
      )
    ) {
      throw new Error(`The alias ${el.alias} is used twice`);
    }
    sources.set(el.alias, {
      ...el,
      optional: 'type' in el && el.type === 'left',
    });
  });

  const field = (name: string) => {
    const [alias, key, ...rest] = String(name).split('.');
    const source = sources.get(alias!);
    const meta = key ? source?.wrapper.getPropMap().get(key) : undefined;
    if (!source || !meta || rest.length > 0) {
      throw new Error(`Unknown field: ${name}`);
    }
    return {
      alias: alias!,
      key: key!,
      meta: source.optional ? { ...meta, canBeNull: true } : meta,
    };
  };

  const selection: [string, string | Aggregate][] = spec.select
    ? Object.entries(spec.select)
    : [...spec.base.wrapper.getPropMap()]
        .filter(([, meta]) => meta)
        .map(([key]) => [String(key), `${spec.base.alias}.${String(key)}`]);
  if (selection.length === 0) {
    throw new Error('The query selects nothing');
  }
  const columns = selection.map(([name, value]): ResultColumn => {
    if (isAggregate(value)) {
      return {
        name,
        aggregate: value,
        meta: aggregateMeta(value, (el) => field(el).meta),
      };
    }
    return { name, field: value, meta: field(value).meta };
  });
  const column = (name: string) => columns.find((el) => el.name === name);

  // The columns a join uses have to be known at that point
  const known = new Set([spec.base.alias]);
  spec.joins.forEach(({ alias, on }) => {
    known.add(alias);
    if (on.length === 0) {
      throw new Error(`The join with ${alias} has no fields`);
    }
    on.forEach((pair) => {
      const aliases = pair.map((el) => field(el).alias);
      if (!aliases.includes(alias) || aliases.some((el) => !known.has(el))) {
        throw new Error(
          `The join with ${alias} cannot use ${pair.join(' and ')}`,
        );
      }
    });
  });

  const grouped =
    spec.group.length > 0 || columns.some((el) => el.aggregate !== undefined);
  const comparable = [
    ...spec.group,
    ...columns.flatMap((el) =>
      el.field !== undefined && spec.distinct ? [el.field] : [],
    ),
    ...columns.flatMap((el) =>
      el.aggregate?.distinct && el.aggregate.field ? [el.aggregate.field] : [],
    ),
  ];
  comparable.forEach((name) => {
    if (['json', 'blob'].includes(field(name).meta.dataType)) {
      throw new Error(`The values of ${name} cannot be compared`);
    }
  });
  if (grouped) {
    const missing = columns.find(
      (el) => el.field && !spec.group.includes(el.field),
    );
    if (missing) {
      throw new Error(`${missing.field} has to be part of groupBy`);
    }
  }
  if (spec.having.length > 0 && !grouped) {
    throw new Error('having needs groupBy or an aggregate');
  }
  spec.order.forEach(({ key, order }) => {
    if (order !== 'ASC' && order !== 'DESC') {
      throw new Error(`Invalid order: ${order}`);
    }
    if (column(key)) {
      return;
    }
    field(key);
    if (grouped && !spec.group.includes(key)) {
      throw new Error(`Cannot order by ${key}, it is not part of groupBy`);
    }
    if (spec.distinct && !columns.some((el) => el.field === key)) {
      throw new Error(`Cannot order by ${key}, distinct needs it in select`);
    }
  });
  return { columns, field, column, grouped };
}
