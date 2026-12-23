import type { DataType } from './props';

export interface ColumnPropsBase {
  primaryKey?: boolean;
  unique?: boolean;
  canBeNull?: boolean;
  dataType: DataType;
}

/** What happens to a row if the row it refers to is deleted */
export type OnDelete = 'cascade' | 'restrict' | 'set null';

/** Class of an entity */
export type EntityClass = abstract new (...args: any[]) => { e_id: string };

export interface ColumnProps extends ColumnPropsBase {
  /**
   * Entity this column refers to, by its `e_id`. The function allows classes that
   * refer to each other.
   */
  references?: () => EntityClass;

  /**
   * Rule for a column that refers to another entity. Without it the database refuses
   * to delete a row that is still in use.
   */
  onDelete?: OnDelete;

  /** Default value in the database, new objects still need a value */
  default?: string | number | boolean | Date | null;

  /**
   * Create an index for this column. Columns with `references` have one unless this
   * is `false`.
   */
  index?: boolean;

  /**
   * Type in the database instead of the one of `dataType`, for all databases or by
   * the name of each, such as `postgres`, `sqlite` and `mariadb`. It goes into the
   * SQL as it is.
   */
  dbType?: string | Record<string, string | undefined>;

  foreignKey?: {
    key: string;
    relation: string;
    schema?: string;
  };
}

type ColumnPropMap<E> = Map<keyof E, ColumnProps>;
type EntityConfig<E> = {
  className: string;
  meta: ColumnPropMap<E>;
};
type EntityProps = {
  name: string;
  version: number;
};

type EntityConstraints = {
  unique: string[][];
  indexes: string[][];
  checks: { expression: string; name?: string }[];
};

type IEntity = {
  e_id: string;
};

function instanceOfEntity(object: any): object is IEntity {
  return (
    object !== undefined &&
    object !== null &&
    object.e_id !== undefined &&
    typeof object.e_id === 'string'
  );
}

export type {
  ColumnPropMap,
  EntityConstraints,
  EntityProps,
  EntityConfig,
  IEntity,
};
export { instanceOfEntity };
