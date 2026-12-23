import type { QInterfaceSearchField } from '../../lib';
import type { EPropertyNames, SortBy } from '../annotation';
import type CoreEntityWrapper from '../CoreEntityWrapper';

/** The entities of a query by their alias */
export type QScope = Record<string, any>;

/** A field with the alias of its entity, such as `c.title` */
export type QField<S extends QScope> = {
  [A in keyof S & string]: `${A}.${EPropertyNames<S[A]> & string}`;
}[keyof S & string];

export type QValue<S extends QScope, F> = F extends `${infer A}.${infer K}`
  ? A extends keyof S
    ? K extends keyof S[A]
      ? S[A][K]
      : never
    : never
  : never;

/** All fields can be null, because the entity may be missing */
export type QOptional<E> = { [K in keyof E]: E[K] | null };

/** Conditions of a query. With several fields all of them have to match. */
export type QWhere<S extends QScope> = {
  [F in QField<S>]?: QInterfaceSearchField<Record<F, QValue<S, F>>, F>;
} & {
  /** At least one of them has to match */
  $or?: QWhere<S>[];
};

export type AggregateName = 'count' | 'sum' | 'avg' | 'min' | 'max';

export interface Aggregate<
  N extends AggregateName = AggregateName,
  F extends string | undefined = string | undefined,
> {
  aggregate: N;
  field: F;
  distinct?: boolean;
}

export type QSelection<S extends QScope> = Record<
  string,
  QField<S> | Aggregate<AggregateName, QField<S> | undefined>
>;

type QResultValue<S extends QScope, V> =
  V extends Aggregate<infer N, infer F>
    ? N extends 'count'
      ? number
      : N extends 'sum' | 'avg'
        ? number | null
        : QValue<S, F> | null
    : QValue<S, V>;

export type QResult<S extends QScope, M> = {
  [K in keyof M]: QResultValue<S, M[K]>;
};

export type QHaving<R> = {
  [K in keyof R]?: QInterfaceSearchField<R, K>;
} & { $or?: QHaving<R>[] };

export interface QPage<R> {
  rows: R[];
  /** Number of rows on all pages */
  total: number;
}

export interface QuerySource {
  alias: string;
  wrapper: CoreEntityWrapper<any>;
}

export interface QueryJoin extends QuerySource {
  type: 'inner' | 'left';
  on: [string, string][];
}

/** A query without anything that depends on the database */
export interface QuerySpec {
  base: QuerySource;
  joins: QueryJoin[];
  where: Record<string, any>[];
  /** Without it the result are the objects of the first entity */
  select?: Record<string, string | Aggregate>;
  group: string[];
  having: Record<string, any>[];
  order: { key: string; order: SortBy }[];
  distinct: boolean;
  limit?: number;
  offset?: number;
}
