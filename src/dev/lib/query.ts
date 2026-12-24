/* eslint-disable max-classes-per-file */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  avg,
  Column,
  type CoreDBCon,
  CoreEntity,
  type CoreEntityWrapper,
  CoreKernelModule,
  count,
  Entity,
  max,
  min,
  sum,
  Unique,
} from '../../classes';
import type { ICoreKernel } from '../../lib';
import { InMemCache } from '../../modules';
import type { TransactionTestOptions } from './transaction';

@Entity('QueryUser')
class QueryUser extends CoreEntity {
  @Column({ dataType: 'string', unique: true })
  login: string;

  @Column({ dataType: 'string', canBeNull: true })
  firstName: string | null;

  constructor(login = '', firstName: string | null = null) {
    super();
    this.login = login;
    this.firstName = firstName;
  }
}

@Entity('QueryBoard')
class QueryBoard extends CoreEntity {
  @Column({ dataType: 'string' })
  title: string;

  @Column({ dataType: 'boolean' })
  archived: boolean;

  @Column({ dataType: 'string', canBeNull: true })
  parent: string | null;

  constructor(title = '', archived = false, parent: string | null = null) {
    super();
    this.title = title;
    this.archived = archived;
    this.parent = parent;
  }
}

@Entity('QueryCard')
@Unique(['board', 'number'])
class QueryCard extends CoreEntity {
  @Column({ dataType: 'string' })
  title: string;

  @Column({ dataType: 'int' })
  number: number;

  @Column({ dataType: 'string', references: () => QueryBoard })
  board: string;

  @Column({ dataType: 'string', canBeNull: true })
  assignee: string | null;

  @Column({ dataType: 'double', canBeNull: true })
  price: number | null;

  @Column({ dataType: 'date', canBeNull: true })
  due: Date | null;

  @Column({ dataType: 'json', canBeNull: true })
  extra: unknown;

  constructor(data: Partial<QueryCard> = {}) {
    super();
    this.title = data.title ?? '';
    this.number = data.number ?? 0;
    this.board = data.board ?? '';
    this.assignee = data.assignee ?? null;
    this.price = data.price ?? null;
    this.due = data.due ?? null;
    this.extra = data.extra ?? null;
  }
}

@Entity('QueryTag')
class QueryTag extends CoreEntity {
  @Column({ dataType: 'serial' })
  number?: number;

  @Column({
    dataType: 'string',
    canBeNull: true,
    foreignKey: { relation: 'query_board', key: 'e_id' },
  })
  boardId: string | null;

  constructor(boardId: string | null = null) {
    super();
    this.boardId = boardId;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

const day = (value: number) => new Date(Date.UTC(2026, 0, value, 12));

/**
 * Tests for searches and queries. Every database runs the same ones, also InMemDB.
 */
export default function testQuery(options: TransactionTestOptions) {
  const run = `q_${process.pid}_${Date.now().toString(36)}`;

  describe('queries', () => {
    let people: CoreDBCon<any, any>;
    let db: CoreDBCon<any, any>;
    let users: CoreEntityWrapper<QueryUser>;
    let boards: CoreEntityWrapper<QueryBoard>;
    let cards: CoreEntityWrapper<QueryCard>;
    let tags: CoreEntityWrapper<QueryTag>;
    let home: QueryBoard;
    let work: QueryBoard;
    let old: QueryBoard;
    let bob: QueryUser;

    beforeAll(async () => {
      people = options.create(new Mod(`${run}_p`, options.kernel), '0');
      users = people.registerEntity(new QueryUser());
      await people.start();

      const module = new Mod(`${run}_t`, options.kernel);
      module.setCache(new InMemCache(module));
      db = options.create(module, '0');
      db.setEntityCache(true);
      boards = db.registerEntity(new QueryBoard());
      cards = db.registerEntity(new QueryCard());
      tags = db.registerEntity(new QueryTag());
      await db.start();

      bob = await users.createObject(new QueryUser('bob', 'Bob'));
      await users.createObject(new QueryUser('eve'));
      home = new QueryBoard('Home');
      work = new QueryBoard('Work', false, home.e_id);
      old = new QueryBoard('Old', true);
      await boards.createBulk([home, work, old]);
      await cards.createBulk([
        new QueryCard({
          title: 'Paint',
          number: 1,
          board: home.e_id,
          assignee: bob.e_id,
          price: 10.5,
          due: day(1),
          extra: { color: 'red' },
        }),
        new QueryCard({ title: 'Clean', number: 2, board: home.e_id }),
        new QueryCard({
          title: 'Mail',
          number: 1,
          board: work.e_id,
          assignee: bob.e_id,
          price: 4,
          due: day(3),
        }),
        new QueryCard({ title: 'Lost', number: 1, board: old.e_id, price: 1 }),
      ]);
    });

    afterAll(async () => {
      await options.cleanUp?.(db);
      await options.cleanUp?.(people);
      await db.disconnect();
      await people.disconnect();
    });

    const titles = async (
      search: Parameters<typeof cards.getObjList>[0] extends infer Q
        ? NonNullable<Q> extends { search?: infer T }
          ? T
          : never
        : never,
    ) => (await cards.getObjList({ search })).map((el) => el.title).sort();

    describe('search', () => {
      test('greaterOrEqual and smallerOrEqual', async () => {
        expect(
          await titles({ price: { mode: 'greaterOrEqual', value: 4 } }),
        ).toEqual(['Mail', 'Paint']);
        expect(
          await titles({ due: { mode: 'smallerOrEqual', value: day(1) } }),
        ).toEqual(['Paint']);
      });

      test('text does not depend on the case', async () => {
        expect(await titles({ title: { mode: 'like', value: 'AI' } })).toEqual([
          'Mail',
          'Paint',
        ]);
      });

      test('text has no wildcards', async () => {
        const number = { mode: 'greaterOrEqual' as const, value: 90 };
        const texts = ['w_1/a%', 'wX1/ab', 'w!1/a\\', "w'1/A%"];
        await cards.createBulk(
          texts.map(
            (title, i) =>
              new QueryCard({ title, number: 90 + i, board: old.e_id }),
          ),
        );
        const find = (
          mode: 'like' | 'startsWith' | 'endsWith',
          value: string,
        ) => titles({ number, title: { mode, value } });
        try {
          expect(await find('startsWith', 'W_1/')).toEqual(['w_1/a%']);
          expect(await find('startsWith', 'w!')).toEqual(['w!1/a\\']);
          expect((await find('endsWith', 'a%')).sort()).toEqual(
            ['w_1/a%', "w'1/A%"].sort(),
          );
          expect(await find('endsWith', '\\')).toEqual(['w!1/a\\']);
          expect(await find('like', '_')).toEqual(['w_1/a%']);
          expect(await find('like', '!1')).toEqual(['w!1/a\\']);
          expect(await find('like', "'1/a%")).toEqual(["w'1/A%"]);
          expect(await find('like', '')).toHaveLength(4);
          // Only the one that really starts with it
          await cards.deleteWhere({
            number,
            title: { mode: 'startsWith', value: 'w_1/' },
          });
          expect(await titles({ number })).toHaveLength(3);
        } finally {
          await cards.deleteWhere({ number });
        }
      });

      test('$or', async () => {
        expect(
          await titles({
            board: home.e_id,
            $or: [{ title: 'Paint' }, { price: null }, { title: 'Mail' }],
          }),
        ).toEqual(['Clean', 'Paint']);
        expect(await titles({ $or: [] })).toEqual([]);
        expect(await titles({ $or: [{}] })).toHaveLength(4);
        expect(
          await titles({
            $or: [
              { number: 2 },
              { $or: [{ title: 'Lost' }], price: { mode: 'isNotNull' } },
            ],
          }),
        ).toEqual(['Clean', 'Lost']);
        await expect(titles({ $or: 'x' as any })).rejects.toThrow(
          'Invalid $or',
        );
      });

      test('lists and NULL', async () => {
        expect(
          await titles({ assignee: { mode: 'in', value: [bob.e_id, null] } }),
        ).toEqual(['Mail', 'Paint']);
        expect(
          await titles({ assignee: { mode: 'notIn', value: ['x', null] } }),
        ).toEqual(['Mail', 'Paint']);
        expect(
          await titles({ assignee: { mode: 'notIn', value: [null] } }),
        ).toEqual(['Mail', 'Paint']);
        expect(await titles({ assignee: { mode: 'in', value: [] } })).toEqual(
          [],
        );
        expect(
          await titles({ assignee: { mode: 'notIn', value: [] } }),
        ).toHaveLength(4);
        expect(await titles({ assignee: { mode: 'not', value: 'x' } })).toEqual(
          ['Mail', 'Paint'],
        );
      });

      test('values of another entity', async () => {
        expect(
          await titles({
            number: 1,
            board: {
              mode: 'in',
              value: boards.select('e_id', { archived: false }),
            },
          }),
        ).toEqual(['Mail', 'Paint']);
        expect(
          await titles({
            board: {
              mode: 'notIn',
              value: boards.select('e_id', { archived: false }),
            },
          }),
        ).toEqual(['Lost']);
      });

      test('values of the same entity, of another module and nested', async () => {
        expect(
          (
            await boards.getObjList({
              search: {
                e_id: { mode: 'in', value: boards.select('parent') },
              },
            })
          ).map((el) => el.title),
        ).toEqual(['Home']);
        // One parent is NULL, NOT IN would find nothing
        expect(
          (
            await boards.getObjList({
              search: {
                e_id: { mode: 'notIn', value: boards.select('parent') },
              },
              order: [{ key: 'title', order: 'ASC' }],
            })
          ).map((el) => el.title),
        ).toEqual(['Old', 'Work']);
        expect(
          await titles({
            assignee: { mode: 'in', value: users.select('e_id') },
          }),
        ).toEqual(['Mail', 'Paint']);
        // Without a value it is not in there either
        expect(
          await titles({
            assignee: { mode: 'notIn', value: users.select('e_id') },
          }),
        ).toEqual(['Clean', 'Lost']);
        const nested = boards.select('e_id', {
          e_id: {
            mode: 'notIn',
            value: cards.select('board', {
              number: 2,
              board: { mode: 'notIn', value: boards.select('parent') },
            }),
          },
          archived: true,
        });
        expect(await titles({ board: { mode: 'in', value: nested } })).toEqual([
          'Lost',
        ]);
      });

      test('works with count, find and exists', async () => {
        const board = {
          mode: 'in' as const,
          value: boards.select('e_id', { title: 'Work' }),
        };
        expect(await cards.count({ board })).toBe(1);
        expect((await cards.findObj({ board }))?.title).toBe('Mail');
        expect(await cards.exists({ board, number: 2 })).toBe(false);
      });

      test('unknown fields are refused', async () => {
        await expect(titles({ missing: 1 } as any)).rejects.toThrow('Unknown');
        await expect(
          titles({ $or: [{ '1 = 1 --': 1 }] } as any),
        ).rejects.toThrow('Unknown');
        expect(() => boards.select('missing' as any)).toThrow('Unknown');
      });

      test('NULL is last, or first with DESC', async () => {
        const list = async (order: 'ASC' | 'DESC') =>
          (await cards.getObjList({ order: [{ key: 'price', order }] })).map(
            (el) => el.price,
          );
        expect(await list('ASC')).toEqual([1, 4, 10.5, null]);
        expect(await list('DESC')).toEqual([null, 10.5, 4, 1]);
      });
    });

    describe('query', () => {
      test('joins', async () => {
        const rows = await cards
          .query('c')
          .join(boards, 'b', ['c.board', 'b.e_id'])
          .leftJoin(users, 'u', ['c.assignee', 'u.e_id'])
          .where({ 'b.archived': false })
          .select({
            cardTitle: 'c.title',
            board: 'b.title',
            firstName: 'u.firstName',
            due: 'c.due',
            extra: 'c.extra',
            archived: 'b.archived',
          })
          .orderBy('b.title')
          .orderBy('c.number', 'DESC')
          .list();
        expect(rows).toEqual([
          {
            cardTitle: 'Clean',
            board: 'Home',
            firstName: null,
            due: null,
            extra: null,
            archived: false,
          },
          {
            cardTitle: 'Paint',
            board: 'Home',
            firstName: 'Bob',
            due: day(1),
            extra: { color: 'red' },
            archived: false,
          },
          {
            cardTitle: 'Mail',
            board: 'Work',
            firstName: 'Bob',
            due: day(3),
            extra: null,
            archived: false,
          },
        ]);
        const name: string | null | undefined = rows[0]?.firstName;
        expect(name).toBeNull();
      });

      test('a join with itself, with words of SQL as names', async () => {
        const rows = await boards
          .query('order')
          .join(boards, 'group', ['order.parent', 'group.e_id'])
          .select({ select: 'order.title', From: 'group.title' })
          .list();
        expect(rows).toEqual([{ select: 'Work', From: 'Home' }]);
      });

      test('a join with several fields', async () => {
        const rows = await cards
          .query('a')
          .join(cards, 'b', ['a.board', 'b.board'], ['a.number', 'b.number'])
          .count();
        expect(rows).toBe(4);
      });

      test('without select it returns the first entity', async () => {
        const row = await cards
          .query('c')
          .join(boards, 'b', ['b.e_id', 'c.board'])
          .where({ 'b.title': 'Work' })
          .first();
        expect(row?.title).toBe('Mail');
        expect(row?.due).toEqual(day(3));
        expect(Object.keys(row!).sort()).toEqual(
          [...cards.getPropMap().keys()].sort(),
        );
        expect(
          await cards.query('c').where({ 'c.title': 'none' }).first(),
        ).toBeNull();
      });

      test('conditions with $or, a missing match and other queries', async () => {
        const base = cards
          .query('c')
          .leftJoin(users, 'u', ['c.assignee', 'u.e_id'])
          .select({ title: 'c.title' })
          .orderBy('title');
        expect(
          await base
            .where({ $or: [{ 'u.e_id': null }, { 'c.title': 'Mail' }] })
            .list(),
        ).toEqual([{ title: 'Clean' }, { title: 'Lost' }, { title: 'Mail' }]);
        expect(
          await base
            .where({
              'c.board': {
                mode: 'notIn',
                value: boards.select('e_id', { archived: true }),
              },
            })
            .where({ 'c.number': 1 })
            .list(),
        ).toEqual([{ title: 'Mail' }, { title: 'Paint' }]);
        // The start is still the same
        expect(await base.list()).toHaveLength(4);
      });

      test('groups', async () => {
        const base = cards
          .query('c')
          .join(boards, 'b', ['c.board', 'b.e_id'])
          .groupBy('b.e_id', 'b.title')
          .select({
            title: 'b.title',
            cards: count(),
            prices: count('c.price'),
            total: sum('c.price'),
            average: avg('c.number'),
            first: min('c.due'),
            last: max('c.title'),
          })
          .orderBy('title');
        expect(await base.list()).toEqual([
          {
            title: 'Home',
            cards: 2,
            prices: 1,
            total: 10.5,
            average: 1.5,
            first: day(1),
            last: 'Paint',
          },
          {
            title: 'Old',
            cards: 1,
            prices: 1,
            total: 1,
            average: 1,
            first: null,
            last: 'Lost',
          },
          {
            title: 'Work',
            cards: 1,
            prices: 1,
            total: 4,
            average: 1,
            first: day(3),
            last: 'Mail',
          },
        ]);
        const large = base.having({
          cards: { mode: 'greaterThan', value: 1 },
        });
        expect((await large.list()).map((el) => el.title)).toEqual(['Home']);
        expect(await large.count()).toBe(1);
        const page = await base
          .having({ total: { mode: 'smallerThan', value: 5 } })
          .orderBy('cards', 'DESC')
          .page({ page: 1, size: 1 });
        expect(page.total).toBe(2);
        expect(page.rows.map((el) => el.title)).toEqual(['Work']);
      });

      test('numbers over all rows', async () => {
        const fields = {
          all: count(),
          boards: count('c.board', { distinct: true }),
          sum: sum('c.number'),
        };
        const query = cards.query('c').select(fields);
        expect(await query.list()).toEqual([{ all: 4, boards: 3, sum: 5 }]);
        expect(await query.where({ 'c.title': 'none' }).list()).toEqual([
          { all: 0, boards: 0, sum: null },
        ]);
      });

      test('distinct', async () => {
        const query = cards
          .query('c')
          .select({ assignee: 'c.assignee' })
          .distinct()
          .orderBy('assignee');
        expect(await query.list()).toEqual([
          { assignee: bob.e_id },
          { assignee: null },
        ]);
        expect(await query.count()).toBe(2);
      });

      test('pages', async () => {
        const query = cards
          .query('c')
          .select({ title: 'c.title' })
          .orderBy('c.number');
        const pages = [];
        for (const page of [0, 1, 2]) {
          pages.push(await query.page({ page, size: 2 }));
        }
        expect(pages.map((el) => el.total)).toEqual([4, 4, 4]);
        expect(pages.map((el) => el.rows.length)).toEqual([2, 2, 0]);
        // Three cards have the same number, but none is on two pages
        expect(
          pages.flatMap((el) => el.rows.map((row) => row.title)).sort(),
        ).toEqual(['Clean', 'Lost', 'Mail', 'Paint']);
        expect(await query.limit(0).list()).toEqual([]);
        await expect(query.page({ page: -1, size: 2 })).rejects.toThrow(
          'Invalid page',
        );
        await expect(query.page({ page: 0, size: 0 })).rejects.toThrow(
          'Invalid size',
        );
      });

      test('a join with an entity of a module that started later', async () => {
        const rows = await users
          .query('u')
          .leftJoin(cards, 'c', ['c.assignee', 'u.e_id'])
          .groupBy('u.login')
          .select({ login: 'u.login', cards: count('c.e_id') })
          .orderBy('login')
          .list();
        expect(rows).toEqual([
          { login: 'bob', cards: 2 },
          { login: 'eve', cards: 0 },
        ]);
      });

      test('mistakes are refused, by TypeScript as well', async () => {
        const query = cards.query('c');
        const fails = (el: { list: () => Promise<unknown> }, text: string) =>
          expect(el.list()).rejects.toThrow(text);
        // @ts-expect-error unknown field
        await fails(query.where({ 'c.missing': 1 }), 'Unknown field');
        // @ts-expect-error unknown field
        await fails(query.orderBy('c.missing'), 'Unknown field');
        // @ts-expect-error unknown alias
        await fails(query.select({ a: 'x.title' }), 'Unknown field');
        // @ts-expect-error unknown field
        await fails(query.groupBy('c.title; --'), 'Unknown field');
        await fails(query.orderBy('c.title', 'ASC, 1' as any), 'Invalid order');
        await fails(
          query.join(boards, 'c', ['c.board', 'c.e_id']),
          'used twice',
        );
        await fails(
          query.join(boards, 'b;' as any, ['c.board', 'b.e_id'] as any),
          'Invalid alias',
        );
        await fails(query.join(boards, 'b'), 'has no fields');
        await fails(
          query.groupBy('c.board').select({ title: 'c.title' }),
          'has to be part of groupBy',
        );
        await fails(query.select({ a: sum('c.title') }), 'it is no number');
        await fails(
          query.select({ a: 'c.title' }).distinct().orderBy('c.number'),
          'distinct needs it',
        );
        await fails(query.distinct(), 'cannot be compared');
        await fails(
          query.select({ a: 'c.title' }).having({ a: 'x' }),
          'having needs',
        );
        // @ts-expect-error wrong type
        query.where({ 'c.number': 'text' });
      });
    });

    describe('populate', () => {
      test('finds the entity', async () => {
        const [paint] = await cards.getObjList({ search: { title: 'Paint' } });
        const full = await db.populate<QueryCard, 'board', QueryBoard>(
          paint!,
          'board',
        );
        expect(full.board.title).toBe('Home');
        const tag = await tags.createObject(new QueryTag(work.e_id));
        const empty = await tags.createObject(new QueryTag());
        const list = await db.populateMany<QueryTag, 'boardId', QueryBoard>(
          [tag, empty, tag],
          'boardId',
        );
        expect(list.map((el) => el.boardId?.title)).toEqual([
          'Work',
          undefined,
          'Work',
        ]);
        const [own] = await tags.populateMany([tag], 'boardId', boards);
        expect(own?.boardId.title).toBe('Work');
        await expect(tags.populate(tag, 'boardId', cards)).rejects.toThrow(
          'does not refer to',
        );
        await tags.deleteBulk([tag.e_id, empty.e_id]);
      });
    });

    describe('write', () => {
      test('createBulk', async () => {
        expect(await tags.createBulk([])).toEqual([]);
        const list = await tags.createBulk([
          new QueryTag(),
          new QueryTag(),
          new QueryTag(home.e_id),
        ]);
        expect(new Set(list.map((el) => el.number)).size).toBe(3);
        const many = Array.from(
          { length: 1200 },
          (_, i) => new QueryBoard(`many-${i}`),
        );
        await boards.createBulk(many);
        const search = {
          title: { mode: 'startsWith' as const, value: 'many-' },
        };
        expect(await boards.count(search)).toBe(1200);
        expect(await boards.deleteWhere(search)).toBe(1200);
        await expect(
          boards.createBulk([
            new QueryBoard('good'),
            new QueryBoard(null as any),
          ]),
        ).rejects.toThrow('validation failed');
        expect(await boards.exists({ title: 'good' })).toBe(false);
      });

      test('updateWhere and deleteWhere', async () => {
        const list = await boards.createBulk([
          new QueryBoard('w-1'),
          new QueryBoard('w-2'),
          new QueryBoard('x'),
        ]);
        const first = list[0]!.e_id;
        // Now it is in the cache
        await boards.getObjById(first);
        const search = { title: { mode: 'startsWith' as const, value: 'w-' } };
        expect(await boards.updateWhere(search, { archived: true })).toBe(2);
        expect((await boards.getObjById(first))?.archived).toBe(true);
        expect(await boards.updateWhere({ title: 'none' }, { title: '' })).toBe(
          0,
        );
        await expect(boards.updateWhere(search, {})).rejects.toThrow(
          'No fields',
        );
        expect(
          await boards.deleteWhere({
            title: { mode: 'in', value: ['w-1', 'w-2', 'x'] },
            e_id: { mode: 'notIn', value: cards.select('board') },
          }),
        ).toBe(3);
        expect(await boards.getObjById(first)).toBeNull();
      });

      test.each([{}, { title: [] }, { $or: [{ title: 'x' }, {}] }])(
        'an empty search is refused: %j',
        async (search) => {
          await expect(boards.deleteWhere(search as any)).rejects.toThrow(
            'matches all',
          );
          await expect(
            boards.updateWhere(search as any, { title: 'x' }),
          ).rejects.toThrow('matches all');
          expect(await boards.count()).toBe(3);
        },
      );

      test('upsert', async () => {
        const search = { login: 'new' };
        const results = await Promise.all(
          ['A', 'B', 'C', 'D'].map((el) =>
            users.upsert(search, new QueryUser('new', el)),
          ),
        );
        expect(await users.count(search)).toBe(1);
        expect(new Set(results.map((el) => el.e_id)).size).toBe(1);
        // Several fields
        const card = new QueryCard({
          title: 'Again',
          number: 7,
          board: home.e_id,
        });
        const key = { number: 7, board: home.e_id };
        const created = await cards.upsert(key, card);
        await cards.getObjById(created.e_id);
        const changed = await cards.upsert(
          key,
          new QueryCard({ ...key, title: 'Changed' }),
        );
        expect(changed.e_id).toBe(created.e_id);
        expect((await cards.getObjById(created.e_id))?.title).toBe('Changed');
        await cards.delete(created.e_id);
        // Without a constraint
        const found = await users.upsert(
          { firstName: 'Bob' },
          new QueryUser('bob', 'Bob'),
        );
        expect(found.e_id).toBe(bob.e_id);
        await users.deleteWhere(search);
      });

      test('increment', async () => {
        const [card] = await cards.getObjList({ search: { title: 'Clean' } });
        const id = card!.e_id;
        await cards.getObjById(id);
        await Promise.all(
          Array.from({ length: 5 }, () => cards.increment(id, 'number')),
        );
        expect((await cards.getObjById(id))?.number).toBe(7);
        expect(await cards.increment(id, 'number', -5)).toBe(2);
        expect(await cards.increment(id, 'price', 1.5)).toBe(1.5);
        await cards.updateObject(id, { price: null });
        expect(await cards.increment('missing', 'number')).toBeNull();
        await expect(cards.increment(id, 'title')).rejects.toThrow(
          'not a number',
        );
        await expect(cards.increment(id, 'number', 0.5)).rejects.toThrow(
          'Cannot add',
        );
      });
    });
  });
}
