import { createHash } from 'crypto';
import { XUtil } from '../../utils';
import {
  type ColumnProps,
  getColumnMeta,
  getEntityConstraints,
  getEntityMeta,
  type IEntity,
  type OnDelete,
} from '../annotation';
import { MAX_NAME } from './names';
import type { SQLDialect } from './SQLDialect';

export interface ColumnState {
  name: string;
  /** Type as the database calls it */
  type: string;
  nullable: boolean;
  /** SQL of the default value */
  default?: string;
}

export interface UniqueState {
  name: string;
  columns: string[];
}

export interface IndexState {
  name: string;
  columns: string[];
  unique?: boolean;
  /** The index only covers some rows, or uses an expression */
  special?: boolean;
}

export interface ForeignKeyState {
  name: string;
  columns: string[];
  table: string;
  schema?: string;
  references: string[];
  onDelete?: OnDelete;
}

export interface CheckState {
  name: string;
  expression: string;
}

/** A table as it is, or as an entity describes it */
export interface TableState {
  name: string;
  columns: ColumnState[];
  primaryKey: string[];
  unique: UniqueState[];
  indexes: IndexState[];
  foreignKeys: ForeignKeyState[];
  checks: CheckState[];
}

const hash = (text: string) =>
  createHash('sha256').update(text).digest('hex').substring(0, 8);

/** Name of a constraint or an index, always the same for the same input */
export function constraintName(
  table: string,
  columns: string[],
  kind: 'key' | 'idx' | 'fkey' | 'pkey' | 'check',
): string {
  const name = [table, ...columns, kind].join('_');
  if (name.length <= MAX_NAME) {
    return name;
  }
  const end = `_${hash(name)}_${kind}`;
  return name.substring(0, MAX_NAME - end.length) + end;
}

/** Names of columns do not depend on the case, as SQL without quotes */
export const sameName = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

export const sameColumns = (a: string[], b: string[]) =>
  a.length === b.length && a.every((el, i) => sameName(el, b[i]));

const sorted = (list: string[]) => list.map((el) => el.toLowerCase()).sort();

/** The order of the columns does not matter for a unique constraint */
export const sameColumnSet = (a: string[], b: string[]) =>
  sameColumns(sorted(a), sorted(b));

/** Write a value as SQL */
export function literal(value: unknown): string {
  if (value === null) {
    return 'NULL';
  }
  switch (typeof value) {
    case 'number':
      if (!Number.isFinite(value)) {
        throw new Error(`Invalid default: ${value}`);
      }
      return String(value);
    case 'boolean':
      return value ? 'TRUE' : 'FALSE';
    case 'string':
      return `'${value.replace(/'/g, "''")}'`;
    default:
      if (value instanceof Date) {
        return `'${value.toISOString()}'`;
      }
      throw new Error('This type of default is not supported');
  }
}

/** Table and key a column refers to */
export interface Relation {
  table: string;
  key: string;
  schema?: string;
}

/** Table and key a column refers to, the table without the prefix of its module */
export function getRelation(props: ColumnProps): Relation | null {
  if (props.references) {
    const target = props.references();
    const meta = target ? getEntityMeta(target.prototype) : undefined;
    if (!meta) {
      throw new Error('The class in references is not an entity');
    }
    return { table: XUtil.camelToSnakeCase(meta.name), key: 'e_id' };
  }
  if (props.foreignKey) {
    const { relation, key, schema } = props.foreignKey;
    return { table: relation, key, schema };
  }
  return null;
}

function getType(dialect: SQLDialect, props: ColumnProps): string {
  const own =
    typeof props.dbType === 'object'
      ? props.dbType[dialect.name]
      : props.dbType;
  return own ?? dialect.type(props.dataType);
}

/** Describe columns with everything that belongs to a single one of them */
export function describeColumns(
  dialect: SQLDialect,
  table: string,
  columns: [string, ColumnProps][],
  resolve: (props: ColumnProps) => Relation | null = getRelation,
): TableState {
  const state: TableState = {
    name: table,
    columns: [],
    primaryKey: [],
    unique: [],
    indexes: [],
    foreignKeys: [],
    checks: [],
  };
  columns.forEach(([name, props]) => {
    state.columns.push({
      name,
      type: getType(dialect, props),
      nullable: !!props.canBeNull && !props.primaryKey,
      default:
        props.default === undefined
          ? undefined
          : literal(dialect.toDb(props, props.default)),
    });
    if (props.primaryKey) {
      state.primaryKey.push(name);
    } else if (props.unique) {
      state.unique.push({
        name: constraintName(table, [name], 'key'),
        columns: [name],
      });
    }
    const relation = resolve(props);
    if (relation && (!relation.schema || dialect.crossSchema)) {
      state.foreignKeys.push({
        name: constraintName(table, [name], 'fkey'),
        columns: [name],
        table: relation.table,
        schema: relation.schema,
        references: [relation.key],
        onDelete: props.onDelete,
      });
    }
    // Without an index the database reads the whole table for every delete
    const index = props.index ?? !!props.references;
    if (index && !props.primaryKey && !props.unique) {
      state.indexes.push({
        name: constraintName(table, [name], 'idx'),
        columns: [name],
      });
    }
  });
  return state;
}

/** Describe the table of an entity */
export function describeEntity(
  dialect: SQLDialect,
  table: string,
  entity: IEntity,
  resolve?: (props: ColumnProps) => Relation | null,
): TableState {
  const columns = Object.keys(entity).flatMap(
    (key): [string, ColumnProps][] => {
      const props = getColumnMeta(entity, key as keyof IEntity);
      if (props) {
        return [[key, props]];
      }
      switch (typeof entity[key as keyof IEntity]) {
        case 'string':
          return [[key, { dataType: 'string', canBeNull: true }]];
        case 'number':
        case 'bigint' as any:
          return [[key, { dataType: 'int', canBeNull: true }]];
        default:
          return [];
      }
    },
  );
  const state = describeColumns(dialect, table, columns, resolve);
  const { unique, indexes, checks } = getEntityConstraints(entity);
  unique.forEach((el) => {
    if (!state.unique.some((other) => sameColumnSet(other.columns, el))) {
      state.unique.push({
        name: constraintName(table, el, 'key'),
        columns: el,
      });
    }
  });
  indexes.forEach((el) => {
    if (!state.indexes.some((other) => sameColumns(other.columns, el))) {
      state.indexes.push({
        name: constraintName(table, el, 'idx'),
        columns: el,
      });
    }
  });
  checks.forEach(({ expression, name }) => {
    state.checks.push({
      name: name ?? constraintName(table, [hash(expression)], 'check'),
      expression,
    });
  });
  return state;
}

const deleteRules: Record<OnDelete, string> = {
  cascade: 'CASCADE',
  restrict: 'RESTRICT',
  'set null': 'SET NULL',
};

export function columnSQL(column: ColumnState): string {
  return [
    column.name,
    column.type,
    column.default !== undefined ? `DEFAULT ${column.default}` : '',
    column.nullable ? '' : 'NOT NULL',
  ]
    .filter(Boolean)
    .join(' ');
}

export function uniqueSQL({ name, columns }: UniqueState): string {
  return `CONSTRAINT ${name} UNIQUE (${columns.join(', ')})`;
}

export function checkSQL({ name, expression }: CheckState): string {
  return `CONSTRAINT ${name} CHECK (${expression})`;
}

export function foreignKeySQL(
  dialect: SQLDialect,
  schema: string,
  key: ForeignKeyState,
): string {
  const target = dialect.crossSchema
    ? `${key.schema ?? schema}.${key.table}`
    : key.table;
  const rule = key.onDelete ? ` ON DELETE ${deleteRules[key.onDelete]}` : '';
  return `CONSTRAINT ${key.name} FOREIGN KEY (${key.columns.join(', ')}) REFERENCES ${target} (${key.references.join(', ')})${rule}`;
}

/** `CREATE TABLE` with all constraints, without the indexes */
export function createTableSQL(
  dialect: SQLDialect,
  schema: string,
  table: TableState,
  name = table.name,
): string {
  const parts = [
    ...table.columns.map(columnSQL),
    ...(table.primaryKey.length > 0
      ? [
          `CONSTRAINT ${constraintName(table.name, [], 'pkey')} PRIMARY KEY (${table.primaryKey.join(', ')})`,
        ]
      : []),
    ...table.unique.map(uniqueSQL),
    ...table.checks.map(checkSQL),
    ...table.foreignKeys.map((el) => foreignKeySQL(dialect, schema, el)),
  ];
  return `CREATE TABLE ${schema}.${name} (\n  ${parts.join(',\n  ')}\n);`;
}
