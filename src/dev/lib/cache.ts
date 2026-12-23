/* eslint-disable max-classes-per-file */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  Column,
  type CoreCache,
  type CoreDBCon,
  CoreEntity,
  type CoreEntityWrapper,
  CoreKernelModule,
  Entity,
} from '../../classes';
import type { EntityOptions, ICoreKernel, ICoreKernelModule } from '../../lib';
import { InMemDB } from '../../modules';

@Entity('CachedNote')
class CachedNote extends CoreEntity {
  @Column({ dataType: 'string' })
  title: string;

  @Column({ dataType: 'date' })
  day: Date;

  @Column({ dataType: 'blob' })
  data: Buffer;

  @Column({ dataType: 'json', canBeNull: true })
  extra: any;

  constructor(title = '') {
    super();
    this.title = title;
    this.day = new Date('2026-07-01T10:20:30.123Z');
    this.data = Buffer.from([0, 255, 7]);
    this.extra = { tags: ['a'], $date: 5 };
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

export interface CacheTestOptions {
  kernel: ICoreKernel<any>;

  /** Create a cache that is not started yet */
  create: (module: ICoreKernelModule<any, any, any, any, any>) => CoreCache;
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Tests for a cache, every cache runs the same ones
 */
export default function testCache(options: CacheTestOptions) {
  describe('cache', () => {
    const name = `cache_${process.pid}_${Date.now().toString(36)}`;
    const module = new Mod(name, options.kernel);
    let cache: CoreCache;

    beforeAll(async () => {
      cache = options.create(module);
      module.setCache(cache);
      await cache.start();
    });

    afterAll(async () => {
      await cache.stop();
    });

    test.each([
      'text',
      '',
      '5',
      '{"a":1}',
      0,
      -1.5,
      Infinity,
      true,
      false,
      12345678901234567890n,
      new Date('2026-07-01T10:20:30.123Z'),
      Buffer.from([0, 200, 255]),
      [1, 'a', null, [new Date(0)]],
      { a: { b: new Date(5), c: null }, list: [] },
      { $date: 'no date' },
      { $: { $: 1 } },
      { $date: 1, other: 2 },
    ])('keeps the value %o', async (value) => {
      await cache.set('value', value);
      expect(await cache.get('value')).toStrictEqual(value);
      expect(await cache.exist('value')).toBe(true);
      await cache.delete('value');
      expect(await cache.exist('value')).toBe(false);
      expect(await cache.get('value')).toBeNull();
    });

    test('values that cannot be kept are refused', async () => {
      await expect(cache.set('bad', undefined)).rejects.toThrow('cannot be');
      await expect(cache.set('bad', { a: new Map() })).rejects.toThrow('Map');
      expect(await cache.exist('bad')).toBe(false);
    });

    test('values are copies', async () => {
      const value = { list: [1] };
      await cache.set('copy', value);
      value.list.push(2);
      const first = await cache.get<typeof value>('copy');
      expect(first).toEqual({ list: [1] });
      first!.list.push(3);
      expect(await cache.get('copy')).toEqual({ list: [1] });
    });

    test('every value has its own lifetime', async () => {
      await cache.set('short', 1, { ttl: 0.1 });
      await cache.set('long', 2, { ttl: 60 });
      await cache.set('forever', 1, { ttl: 0.1 });
      await cache.set('forever', 3);
      expect(await cache.get('short')).toBe(1);
      await wait(200);
      expect(await cache.get('short')).toBeNull();
      expect(await cache.exist('short')).toBe(false);
      expect(await cache.get('long')).toBe(2);
      expect(await cache.get('forever')).toBe(3);
      for (const ttl of [0, -1, NaN, Infinity, '5' as any]) {
        await expect(cache.set('short', 1, { ttl })).rejects.toThrow(
          'Invalid lifetime',
        );
      }
    });

    describe('getOrSet', () => {
      test('loads a missing value once', async () => {
        const load = vi.fn(async () => {
          await wait(20);
          return { list: [1] };
        });
        const list = await Promise.all(
          Array.from({ length: 10 }, () => cache.getOrSet('load', load)),
        );
        expect(load).toHaveBeenCalledTimes(1);
        list[0]!.list.push(2);
        expect(list[1]).toEqual({ list: [1] });
        expect(await cache.getOrSet('load', load)).toEqual({ list: [1] });
        expect(load).toHaveBeenCalledTimes(1);
      });

      test('uses the lifetime', async () => {
        let count = 0;
        const next = () => {
          count += 1;
          return count;
        };
        expect(await cache.getOrSet('timed', next, { ttl: 0.1 })).toBe(1);
        expect(await cache.getOrSet('timed', next, { ttl: 0.1 })).toBe(1);
        await wait(200);
        expect(await cache.getOrSet('timed', next, { ttl: 0.1 })).toBe(2);
      });

      test('errors and missing values are not stored', async () => {
        const fail = () => {
          throw new Error('stop');
        };
        await expect(cache.getOrSet('error', fail)).rejects.toThrow('stop');
        expect(await cache.getOrSet('error', () => null)).toBeNull();
        expect(await cache.exist('error')).toBe(false);
        expect(await cache.getOrSet('error', () => 1)).toBe(1);
      });

      test('a value deleted while it loads is not stored', async () => {
        const result = cache.getOrSet('outdated', async () => {
          await cache.delete('outdated');
          return 'old';
        });
        expect(await result).toBe('old');
        expect(await cache.get('outdated')).toBeNull();
      });
    });

    describe('scope', () => {
      test('has keys of its own and is cleared separately', async () => {
        const first = cache.scope('server');
        const second = cache.scope('server:1');
        await cache.set('a', 'cache');
        await first.set('a', 'first');
        await first.set('b', 'timed', { ttl: 60 });
        await second.set('a', 'second');
        expect(await cache.get('a')).toBe('cache');
        expect(await cache.scope('server').get('a')).toBe('first');
        expect(await second.get('a')).toBe('second');

        await first.clear();
        expect(await first.get('a')).toBeNull();
        expect(await first.exist('b')).toBe(false);
        expect(await second.get('a')).toBe('second');
        expect(await cache.get('a')).toBe('cache');

        expect(await first.getOrSet('a', () => 'new')).toBe('new');
        expect(await first.exist('a')).toBe(true);
        await first.delete('a');
        expect(await first.exist('a')).toBe(false);
        await second.clear();
        await second.clear();
      });

      test('a value loaded before clear is not used after it', async () => {
        const scope = cache.scope('loading');
        await scope.getOrSet('a', async () => {
          await scope.clear();
          return 'old';
        });
        expect(await scope.get('a')).toBeNull();
      });
    });

    describe('entities', () => {
      const build = async (entity: EntityOptions = {}, enabled = true) => {
        const db: CoreDBCon<any, any> = new InMemDB(module);
        db.setEntityCache(enabled);
        const notes = db.registerEntity(new CachedNote(), entity);
        await notes.init();
        return { db, notes, read: vi.spyOn(db, 'getEntityById') };
      };
      const cached = async (id: string) =>
        cache.getE<CachedNote>('cached_note', id);
      const idOf = async (notes: CoreEntityWrapper<CachedNote>) =>
        (await notes.createObject(new CachedNote('a'))).e_id;

      test('come back with the same types', async () => {
        const { notes, read } = await build();
        const id = await idOf(notes);
        const first = await notes.getObjById(id);
        const second = await notes.getObjById(id);
        expect(read).toHaveBeenCalledTimes(1);
        expect(second).toEqual(first);
        expect(second?.day).toBeInstanceOf(Date);
        expect(Buffer.isBuffer(second?.data)).toBe(true);
        second!.extra.tags.push('b');
        expect((await notes.getObjById(id))?.extra.tags).toEqual(['a']);
      });

      test('clearAllE clears one entity', async () => {
        const note = new CachedNote('a');
        await cache.setE('one', note);
        await cache.setE('two', note);
        expect((await cache.getE('one', note.e_id))?.e_id).toBe(note.e_id);
        await cache.clearAllE('one');
        expect(await cache.getE('one', note.e_id)).toBeNull();
        expect(await cache.getE('two', note.e_id)).not.toBeNull();
        await cache.setE('one', note);
        expect(await cache.getE('one', note.e_id)).not.toBeNull();
        expect(await cache.deleteE('one', note.e_id)).toBe(true);
        expect(await cache.getE('one', note.e_id)).toBeNull();
        expect(await cache.deleteE('two', note.e_id)).toBe(true);
      });

      test('the cache can be set per entity', async () => {
        const off = await build({ cache: false });
        let id = await idOf(off.notes);
        await off.notes.getObjById(id);
        expect(await cached(id)).toBeNull();

        const on = await build({ cache: true }, false);
        id = await idOf(on.notes);
        await on.notes.getObjById(id);
        expect(await cached(id)).not.toBeNull();

        const timed = await build({ cache: { ttl: 0.1 } });
        id = await idOf(timed.notes);
        await timed.notes.getObjById(id);
        expect(await cached(id)).not.toBeNull();
        await wait(200);
        expect(await cached(id)).toBeNull();
      });

      test.each<
        [string, (notes: CoreEntityWrapper<CachedNote>, id: string) => unknown]
      >([
        ['updateObject', (notes, id) => notes.updateObject(id, { title: 'b' })],
        [
          'updateObjectBulk',
          (notes, id) => notes.updateObjectBulk([id], { title: 'b' }),
        ],
        [
          'updateWhere',
          (notes, id) => notes.updateWhere({ e_id: id }, { title: 'b' }),
        ],
        ['delete', (notes, id) => notes.delete(id)],
        ['deleteBulk', (notes, id) => notes.deleteBulk([id])],
        ['deleteWhere', (notes, id) => notes.deleteWhere({ e_id: id })],
      ])('%s leaves nothing old behind', async (_, change) => {
        const { db, notes, read } = await build();
        const id = await idOf(notes);
        await notes.getObjById(id);
        // Somebody reads before the change and gets the answer after it
        await cache.deleteE('cached_note', id);
        let release = () => {};
        const changed = new Promise<void>((resolve) => {
          release = resolve;
        });
        const old = await db.getEntityById(
          { className: 'cached_note', meta: notes.getPropMap() },
          id,
        );
        const copy = { ...old };
        read.mockImplementationOnce(async () => {
          await changed;
          return copy as any;
        });
        const slow = notes.getObjById(id);
        await wait(5);
        await change(notes, id);
        release();
        expect((await slow)?.title).toBe('a');
        expect(await cached(id)).toBeNull();
        expect((await notes.getObjById(id))?.title).not.toBe('a');
      });
    });
  });
}
