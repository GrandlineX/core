import type CoreEntity from '../CoreEntity';
import type CoreEntityWrapper from '../CoreEntityWrapper';
import type { SortBy } from '../annotation';
import { toWholeNumber } from './values';
import type {
  QField,
  QHaving,
  QOptional,
  QPage,
  QResult,
  QScope,
  QSelection,
  QuerySpec,
  QWhere,
} from './types';

type On<S extends QScope> = [QField<S>, QField<S>];

function positive(name: string, value: unknown): number {
  const number = toWholeNumber(name, value);
  if (number === undefined || number < 0) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return number;
}

/** Runs queries, implemented by the database connection */
export interface QueryRunner {
  runQuery(spec: QuerySpec): Promise<any[]>;
  countQuery(spec: QuerySpec): Promise<number>;
}

/**
 * A query over several entities. Every function returns a new query, so one can be the
 * start of several others. The result does not go into the entity cache.
 *
 * @template S - The entities by their alias
 * @template R - A row of the result
 */
export class CoreQuery<S extends QScope, R> {
  private readonly runner: QueryRunner;

  private readonly spec: QuerySpec;

  constructor(runner: QueryRunner, spec: QuerySpec) {
    this.runner = runner;
    this.spec = spec;
  }

  /** Start with all objects of an entity */
  static from<E extends CoreEntity, A extends string>(
    runner: QueryRunner,
    wrapper: CoreEntityWrapper<E>,
    alias: A,
  ): CoreQuery<Record<A, E>, E> {
    return new CoreQuery(runner, {
      base: { alias, wrapper },
      joins: [],
      where: [],
      group: [],
      having: [],
      order: [],
      distinct: false,
    });
  }

  /** Only rows that have a match in the other entity */
  join<N extends CoreEntity, A extends string>(
    wrapper: CoreEntityWrapper<N>,
    alias: A,
    ...on: On<S & Record<A, N>>[]
  ): CoreQuery<S & Record<A, N>, R> {
    return this.next({
      joins: [...this.spec.joins, { type: 'inner', wrapper, alias, on }],
    });
  }

  /** Also rows without a match, the fields of the other entity are null then */
  leftJoin<N extends CoreEntity, A extends string>(
    wrapper: CoreEntityWrapper<N>,
    alias: A,
    ...on: On<S & Record<A, N>>[]
  ): CoreQuery<S & Record<A, QOptional<N>>, R> {
    return this.next({
      joins: [...this.spec.joins, { type: 'left', wrapper, alias, on }],
    });
  }

  /** Several calls add up, all conditions have to match */
  where(search: QWhere<S>): CoreQuery<S, R> {
    return this.next({ where: [...this.spec.where, search] });
  }

  /** Fields of the result by their name */
  select<M extends QSelection<S>>(fields: M): CoreQuery<S, QResult<S, M>> {
    return this.next({ select: fields as QuerySpec['select'] });
  }

  groupBy(...fields: QField<S>[]): CoreQuery<S, R> {
    return this.next({ group: [...this.spec.group, ...fields] });
  }

  /** Conditions for groups, by the names in {@link select} */
  having(search: QHaving<R>): CoreQuery<S, R> {
    return this.next({ having: [...this.spec.having, search] });
  }

  /**
   * Several calls add up. Rows without a value come last, with `DESC` first.
   * @param field of an entity, or a name in {@link select}
   */
  orderBy(
    field: QField<S> | (keyof R & string),
    order: SortBy = 'ASC',
  ): CoreQuery<S, R> {
    return this.next({
      order: [
        ...this.spec.order,
        { key: field, order: String(order).toUpperCase() as SortBy },
      ],
    });
  }

  /** Every row only once */
  distinct(): CoreQuery<S, R> {
    return this.next({ distinct: true });
  }

  limit(limit: number): CoreQuery<S, R> {
    return this.next({ limit: positive('limit', limit) });
  }

  offset(offset: number): CoreQuery<S, R> {
    return this.next({ offset: positive('offset', offset) });
  }

  async list(): Promise<R[]> {
    return this.runner.runQuery(this.spec);
  }

  async first(): Promise<R | null> {
    const [row] = await this.limit(1).list();
    return row ?? null;
  }

  /** Number of rows, without `limit` and `offset` */
  async count(): Promise<number> {
    return this.runner.countQuery({
      ...this.spec,
      order: [],
      limit: undefined,
      offset: undefined,
    });
  }

  /**
   * One page and the number of all rows. More fields are added to the order, so that
   * rows with the same values do not change their page.
   * @param options the first page is 0
   */
  async page(options: { page: number; size: number }): Promise<QPage<R>> {
    const page = positive('page', options.page);
    const size = positive('size', options.size);
    if (size === 0) {
      throw new Error(`Invalid size: ${options.size}`);
    }
    const sorted = this.next<S, R>({
      order: [
        ...this.spec.order,
        ...this.getUniqueOrder().map((key) => ({ key, order: 'ASC' as const })),
      ],
    });
    return {
      rows: await sorted
        .limit(size)
        .offset(page * size)
        .list(),
      total: await this.count(),
    };
  }

  /** Fields that give every row its own place */
  private getUniqueOrder(): string[] {
    const { base, joins, group, distinct, select } = this.spec;
    if (distinct) {
      return Object.keys(
        select ?? Object.fromEntries(base.wrapper.getPropMap()),
      );
    }
    if (
      group.length > 0 ||
      Object.values(select ?? {}).some((el) => typeof el !== 'string')
    ) {
      return group;
    }
    return [base, ...joins].map((el) => `${el.alias}.e_id`);
  }

  private next<T extends QScope, N>(
    change: Partial<QuerySpec>,
  ): CoreQuery<T, N> {
    return new CoreQuery<T, N>(this.runner, { ...this.spec, ...change });
  }
}
