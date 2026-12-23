import type { Aggregate } from './types';

/** Number of rows, or of the rows with a value in this field */
export function count(): Aggregate<'count', undefined>;
export function count<F extends string>(
  field: F,
  options?: { distinct?: boolean },
): Aggregate<'count', F>;
export function count(
  field?: string,
  options: { distinct?: boolean } = {},
): Aggregate<'count'> {
  return { aggregate: 'count', field, distinct: options.distinct };
}

/** Sum of a number, null without rows */
export function sum<F extends string>(field: F): Aggregate<'sum', F> {
  return { aggregate: 'sum', field };
}

/** Average of a number, null without rows */
export function avg<F extends string>(field: F): Aggregate<'avg', F> {
  return { aggregate: 'avg', field };
}

/** Smallest value, null without rows */
export function min<F extends string>(field: F): Aggregate<'min', F> {
  return { aggregate: 'min', field };
}

/** Largest value, null without rows */
export function max<F extends string>(field: F): Aggregate<'max', F> {
  return { aggregate: 'max', field };
}
