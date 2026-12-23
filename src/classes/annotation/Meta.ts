import 'reflect-metadata';

import type { ObjectLike } from './lib/props';
import type { ColumnProps, EntityConstraints, EntityProps } from './lib/types';

const columnKey = Symbol('column');
const entityKey = Symbol('entity');
const constraintKey = Symbol('constraints');

function getEntityMeta<T extends ObjectLike>(
  target: T,
): EntityProps | undefined {
  return Reflect.getMetadata(entityKey, target.constructor.prototype);
}

function Column(props: ColumnProps): PropertyDecorator {
  return Reflect.metadata(columnKey, props);
}

function getColumnMeta<T>(
  target: T,
  propertyKey: keyof T,
): ColumnProps | undefined {
  if (typeof propertyKey === 'number') {
    throw new Error('no numeric objkey is allowed');
  }

  return Reflect.getMetadata(columnKey, target as object, propertyKey);
}

function getEntityConstraints(target: ObjectLike): EntityConstraints {
  return (
    Reflect.getMetadata(constraintKey, target.constructor.prototype) ?? {
      unique: [],
      indexes: [],
      checks: [],
    }
  );
}

function addConstraint(
  add: (old: EntityConstraints) => Partial<EntityConstraints>,
): ClassDecorator {
  return (target) => {
    // Includes those of a parent class. The last decorator runs first.
    const old = getEntityConstraints(target.prototype);
    Reflect.defineMetadata(
      constraintKey,
      { ...old, ...add(old) },
      target.prototype,
    );
  };
}

/** No two rows have the same values in these fields */
function Unique<T>(fields: (keyof T & string)[]): ClassDecorator {
  return addConstraint((old) => ({ unique: [fields, ...old.unique] }));
}

/** An index over several fields, their order matters */
function Index<T>(fields: (keyof T & string)[]): ClassDecorator {
  return addConstraint((old) => ({ indexes: [fields, ...old.indexes] }));
}

/**
 * A condition that every row meets
 * @param expression SQL that goes to the database as it is
 */
function Check(expression: string, name?: string): ClassDecorator {
  return addConstraint((old) => ({
    checks: [{ expression, name }, ...old.checks],
  }));
}

function validateColumnMeta(props?: ColumnProps): boolean {
  if (!props) {
    return false;
  }

  if (props.canBeNull && props.primaryKey) {
    return false;
  }
  if (props.foreignKey && props.references) {
    return false;
  }
  // They refer to the e_id
  if (
    props.references &&
    !['uuid', 'string', 'text'].includes(props.dataType)
  ) {
    return false;
  }
  if (props.onDelete && !props.foreignKey && !props.references) {
    return false;
  }
  if (props.onDelete === 'set null' && !props.canBeNull) {
    return false;
  }
  if (
    (props.foreignKey || props.references) &&
    (!props.dataType ||
      props.dataType === 'float' ||
      props.dataType === 'double' ||
      props.dataType === 'blob' ||
      props.dataType === 'boolean')
  ) {
    return false;
  }

  return true;
}

const Entity = (name: string, version = 0): ClassDecorator => {
  return (target) => {
    const metadata = {
      name,
      version,
    };
    Reflect.defineMetadata(entityKey, metadata, target.prototype);
  };
};

function validateEntity<T extends ObjectLike>(target: T): boolean {
  const meta = getEntityMeta(target);
  if (!meta) {
    return false;
  }
  const keys = Object.keys(target) as (keyof T)[];
  for (const key of keys) {
    const cMeta = getColumnMeta(target, key);
    if (cMeta && !validateColumnMeta(cMeta)) {
      return false;
    }
  }
  const { unique, indexes } = getEntityConstraints(target);
  return [...unique, ...indexes].every(
    (fields) =>
      fields.length > 0 && fields.every((el) => keys.includes(el as keyof T)),
  );
}

export {
  Unique,
  Index,
  Check,
  getEntityConstraints,
  Entity,
  getEntityMeta,
  validateEntity,
  Column,
  getColumnMeta,
  validateColumnMeta,
  columnKey,
  entityKey,
};
