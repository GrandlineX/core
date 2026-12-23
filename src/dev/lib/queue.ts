/* eslint-disable max-classes-per-file */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import {
  Column,
  type CoreDBCon,
  type CoreEntityWrapper,
  CoreKernelModule,
  CoreQueueItem,
  CoreQueueService,
  Entity,
  type QueueOptions,
} from '../../classes';
import type { ICoreKernel } from '../../lib';
import { InMemDB } from '../../modules';
import type { TransactionTestOptions } from './transaction';

@Entity('QueueJob')
class QueueJob extends CoreQueueItem {
  @Column({ dataType: 'string' })
  title: string;

  constructor(title = '') {
    super();
    this.title = title;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

class Queue extends CoreQueueService<QueueJob> {
  seen: string[] = [];

  work: (item: QueueJob) => Promise<void> = async () => {};

  constructor(
    jobs: CoreEntityWrapper<QueueJob>,
    module: Mod,
    options?: QueueOptions,
  ) {
    super('queue', jobs, module, options);
  }

  async handle(item: QueueJob) {
    this.seen.push(item.title);
    await this.work(item);
  }
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Tests for the queue service. Every database runs the same ones, also InMemDB.
 */
export default function testQueue(options: TransactionTestOptions) {
  describe('queue', () => {
    const module = new Mod(
      `w_${process.pid}_${Date.now().toString(36)}`,
      options.kernel,
    );
    let db: CoreDBCon<any, any>;
    let jobs: CoreEntityWrapper<QueueJob>;
    let queue: Queue;

    const create = (settings?: QueueOptions) => {
      queue = new Queue(jobs, module, settings);
      return queue;
    };
    const add = async (...titles: string[]) => {
      const list: QueueJob[] = [];
      for (const title of titles) {
        list.push(await queue.add(new QueueJob(title)));
      }
      return list;
    };
    const count = (state: QueueJob['state']) => jobs.count({ state });
    const until = (fn: () => Promise<void> | void) =>
      vi.waitFor(fn, { timeout: 5000, interval: 10 });

    beforeAll(async () => {
      db = options.create(module, '0');
      jobs = db.registerEntity(new QueueJob());
      await db.start();
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await queue.stop();
      for (const job of await jobs.getObjList()) {
        await jobs.delete(job.e_id);
      }
    });

    afterAll(async () => {
      await options.cleanUp?.(db);
      await db.disconnect();
    });

    test('works through all items in order, an error does not end it', async () => {
      create({ batchSize: 2 });
      queue.work = async (item) => {
        expect(item.state).toBe('running');
        expect((await jobs.getObjById(item.e_id))?.state).toBe('running');
        if (item.title === 'b') {
          throw new Error('broken');
        }
      };
      const [, b] = await add('a', 'b', 'c', 'd', 'e');
      expect(queue.seen).toEqual([]);
      await queue.start();
      await until(async () => expect(await count('done')).toBe(4));
      expect(queue.seen).toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(await jobs.getObjById(b.e_id)).toMatchObject({
        state: 'error',
        error: 'broken',
      });

      await add('f');
      await until(async () => expect(await count('done')).toBe(5));

      // Try it again
      queue.work = async () => {};
      await jobs.updateObject(b.e_id, { state: 'pending' });
      await queue.wake();
      await until(async () => expect(await count('done')).toBe(6));
      expect((await jobs.getObjById(b.e_id))?.error).toBeNull();
    });

    test('never works on two items at once', async () => {
      create();
      let active = 0;
      let most = 0;
      queue.work = async () => {
        active += 1;
        most = Math.max(most, active);
        await wait(5);
        active -= 1;
      };
      await queue.start();
      await Promise.all(
        Array.from({ length: 12 }, (_, i) => add(i.toString())),
      );
      await until(async () => expect(await count('done')).toBe(12));
      expect(most).toBe(1);
      expect(new Set(queue.seen).size).toBe(12);
      expect(queue.seen).toHaveLength(12);
    });

    test('opens items again that were running at the end of the app', async () => {
      create();
      const job = new QueueJob('lost');
      job.state = 'running';
      await jobs.createObject(job);
      await queue.start();
      await until(async () => expect(await count('done')).toBe(1));
      expect(queue.seen).toEqual(['lost']);
    });

    test('stop waits for the current item and keeps the others', async () => {
      create();
      queue.work = () => wait(100);
      await add('a', 'b');
      await queue.start();
      await until(() => expect(queue.seen).toEqual(['a']));
      await queue.stop();
      expect(await count('done')).toBe(1);
      expect(await count('pending')).toBe(1);
      await add('c');
      await wait(50);
      expect(queue.seen).toEqual(['a']);
      expect(queue.isActive()).toBe(false);

      await queue.start();
      await until(async () => expect(await count('done')).toBe(3));
      expect(queue.seen).toEqual(['a', 'b', 'c']);
    });

    test('a restart during a long item does not start it twice', async () => {
      create({ stopTimeout: 10 });
      queue.work = () => wait(150);
      await add('a');
      await queue.start();
      await until(() => expect(queue.seen).toEqual(['a']));
      await queue.stop();
      expect(await count('running')).toBe(1);
      await queue.start();
      await add('b');
      await until(async () => expect(await count('done')).toBe(2));
      expect(queue.seen).toEqual(['a', 'b']);
    });

    test('keeps a state that was set in handle', async () => {
      create();
      queue.work = async (item) => {
        if (queue.seen.length < 3) {
          await jobs.updateObject(item.e_id, { state: 'pending' });
        }
      };
      await queue.start();
      await add('again');
      await until(async () => expect(await count('done')).toBe(1));
      expect(queue.seen).toEqual(['again', 'again', 'again']);
    });

    test('deletes finished items if wanted', async () => {
      create({ deleteDone: true });
      queue.work = async (item) => {
        if (item.title === 'bad') {
          throw new Error('broken');
        }
      };
      await queue.start();
      await add('good', 'bad');
      await until(async () => expect(await count('error')).toBe(1));
      expect(await jobs.count()).toBe(1);
    });

    test('looks for new items on its own, also after an error', async () => {
      create({ pollTime: 30 });
      await queue.start();
      await wait(20);
      await jobs.createObject(new QueueJob('direct'));
      await until(async () => expect(await count('done')).toBe(1));

      const broken = vi
        .spyOn(jobs, 'updateWhere')
        .mockRejectedValueOnce(new Error('no connection'));
      await add('later');
      await until(async () => expect(await count('done')).toBe(2));
      expect(broken).toHaveBeenCalled();
    });

    test('starts after the end of a transaction', async () => {
      create();
      await queue.start();
      if (db instanceof InMemDB) {
        // It has no transactions
        return;
      }
      await db.transaction(async () => {
        await add('saved');
        await wait(50);
        expect(queue.seen).toEqual([]);
      });
      await until(async () => expect(await count('done')).toBe(1));
      await expect(
        db.transaction(async () => {
          await add('undone');
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      await wait(50);
      expect(queue.seen).toEqual(['saved']);
    });

    test('refuses settings that make no sense', () => {
      expect(() => new Queue(jobs, module, { batchSize: 0 })).toThrow(
        'greater than 0',
      );
      expect(() => new Queue(jobs, module, { pollTime: NaN })).toThrow(
        'greater than 0',
      );
    });
  });
}
