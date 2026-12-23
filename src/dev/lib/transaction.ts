/* eslint-disable max-classes-per-file */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  Column,
  type CoreDBCon,
  CoreDBPrefab,
  CoreDBUpdate,
  CoreEntity,
  type CoreEntityWrapper,
  CoreKernelModule,
  CoreSQLCon,
  Entity,
} from '../../classes';
import type { ICoreKernel, ICoreKernelModule } from '../../lib';
import { InMemCache } from '../../modules';

@Entity('Stock')
class Stock extends CoreEntity {
  @Column({ dataType: 'string' })
  name: string;

  @Column({ dataType: 'int' })
  amount: number;

  constructor(name = '', amount = 0) {
    super();
    this.name = name;
    this.amount = amount;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

export interface TransactionTestOptions {
  kernel: ICoreKernel<any>;

  /** Create a connection that is not started yet */
  create: (
    module: ICoreKernelModule<any, any, any, any, any>,
    version: string,
  ) => CoreDBCon<any, any>;

  /** Version 3 supported this database */
  hasVersion3?: boolean;

  /** Remove the data of a connection that is still open */
  cleanUp?: (db: CoreDBCon<any, any>) => Promise<void>;
}

/** A promise that is resolved from outside */
function gate() {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

const pause = (ms = 20) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Tests for the transactions of a SQL database. Every bundle runs the same ones.
 */
export default function testTransaction(options: TransactionTestOptions) {
  const run = `tx_${process.pid}_${Date.now().toString(36)}`;
  let count = 0;

  const nextName = () => {
    count += 1;
    return `${run}_${count}`;
  };

  const build = (name: string, version = '0') => {
    const module = new Mod(name, options.kernel);
    const cache = new InMemCache(module);
    module.setCache(cache);
    const db = options.create(module, version);
    db.setEntityCache(true);
    return { db, cache, stock: db.registerEntity(new Stock()) };
  };

  const close = async (db: CoreDBCon<any, any>) => {
    await options.cleanUp?.(db);
    await db.disconnect();
  };

  describe('transactions', () => {
    let db: CoreDBCon<any, any>;
    let stock: CoreEntityWrapper<Stock>;

    beforeAll(async () => {
      ({ db, stock } = build(nextName()));
      await db.start();
    });

    afterAll(async () => {
      await close(db);
    });

    const names = async (start: string) =>
      (
        await stock.getObjList({
          search: { name: { mode: 'startsWith', value: start } },
        })
      )
        .map((el) => el.name)
        .sort();

    const table = () => db.getSchema().tableName('Stock');

    test('saves everything and returns the result', async () => {
      const result = await db.transaction(async () => {
        expect(db.isInTransaction()).toBe(true);
        const { e_id: id } = await stock.createObject(new Stock('save-1'));
        await stock.createObject(new Stock('save-2'));
        await stock.updateObject(id, { name: 'save-3' });
        await db.setConfig('save', 'yes');
        // Its own changes are visible
        expect(await names('save')).toEqual(['save-2', 'save-3']);
        return 42;
      });
      expect(result).toBe(42);
      expect(db.isInTransaction()).toBe(false);
      expect(await names('save')).toEqual(['save-2', 'save-3']);
      expect((await db.getConfig('save'))?.c_value).toBe('yes');
    });

    test('undoes everything after an error and passes it on', async () => {
      const kept = await stock.createObject(new Stock('undo-1', 1));
      const error = new Error('stop');
      await expect(
        db.transaction(async () => {
          await stock.createObject(new Stock('undo-2'));
          await stock.updateObject(kept.e_id, { amount: 2 });
          await db.setConfig('undo', 'yes');
          await db.runScripts({
            exec: `DELETE FROM ${table()} WHERE name = 'undo-1';`,
            param: [],
          });
          throw error;
        }),
      ).rejects.toBe(error);
      expect(await names('undo')).toEqual(['undo-1']);
      expect((await stock.getObjById(kept.e_id))?.amount).toBe(1);
      expect(await db.configExist('undo')).toBe(false);
    });

    test('allows calls at the same time', async () => {
      const list = Array.from({ length: 20 }, (_, i) => `many-${i}`);
      await db.transaction(async () => {
        await Promise.all(
          list.map((name) => stock.createObject(new Stock(name))),
        );
      });
      expect(await names('many')).toEqual([...list].sort());
    });

    test('others do not see changes that are not saved', async () => {
      const { open, opened } = gate();
      const seen = opened.then(() => names('hidden'));
      await expect(
        db.transaction(async () => {
          await stock.createObject(new Stock('hidden'));
          open();
          await pause();
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      expect(await seen).toEqual([]);
    });

    test('does not undo the changes of others', async () => {
      const { open, opened } = gate();
      const other = opened.then(() => stock.createObject(new Stock('other-1')));
      await expect(
        db.transaction(async () => {
          await stock.createObject(new Stock('other-2'));
          open();
          await pause();
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      await other;
      expect(await names('other')).toEqual(['other-1']);
    });

    test('several at the same time', async () => {
      const { e_id: id } = await stock.createObject(new Stock('counter', 0));
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) =>
          db.transaction(async () => {
            await db.runScripts({
              exec: `UPDATE ${table()} SET amount = amount + 1 WHERE name = 'counter';`,
              param: [],
            });
            await pause(1);
            if (i % 2 === 0) {
              throw new Error('stop');
            }
          }),
        ),
      );
      expect(results.filter((el) => el.status === 'fulfilled').length).toBe(5);
      expect((await stock.getObjById(id))?.amount).toBe(5);
    });

    test('a nested one only undoes its own changes', async () => {
      await db.transaction(async () => {
        await stock.createObject(new Stock('nested-1'));
        await expect(
          db.transaction(async () => {
            await stock.createObject(new Stock('nested-2'));
            await db.transaction(async () => {
              await stock.createObject(new Stock('nested-3'));
            });
            throw new Error('inner');
          }),
        ).rejects.toThrow('inner');
        await db.transaction(async () => {
          await stock.createObject(new Stock('nested-4'));
        });
      });
      expect(await names('nested')).toEqual(['nested-1', 'nested-4']);
    });

    test('nested ones at the same time', async () => {
      await db.transaction(async () => {
        await Promise.allSettled(
          [1, 2, 3, 4].map((i) =>
            db.transaction(async () => {
              await stock.createObject(new Stock(`parallel-${i}`));
              await pause(1);
              if (i % 2 === 0) {
                throw new Error('stop');
              }
            }),
          ),
        );
      });
      expect(await names('parallel')).toEqual(['parallel-1', 'parallel-3']);
    });

    test('a failed query can be caught in a nested one', async () => {
      await db.transaction(async () => {
        await stock.createObject(new Stock('caught-1'));
        await expect(
          db.transaction(() =>
            db.runScripts({
              exec: `DELETE FROM ${db.getSchema().tableName('missing')};`,
              param: [],
            }),
          ),
        ).rejects.toThrow('missing');
        await stock.createObject(new Stock('caught-2'));
      });
      expect(await names('caught')).toEqual(['caught-1', 'caught-2']);
    });

    test('a timer that outlives it continues without it', async () => {
      const { open, opened } = gate();
      let late: Promise<unknown> = Promise.resolve();
      await db.transaction(async () => {
        late = opened.then(async () => {
          expect(db.isInTransaction()).toBe(false);
          await stock.createObject(new Stock('late'));
        });
      });
      open();
      await late;
      expect(await names('late')).toEqual(['late']);
    });

    test('the cache keeps the old state until the end', async () => {
      const { db: other, stock: cached, cache } = build(nextName());
      await other.start();
      const { e_id: id } = await cached.createObject(new Stock('cached', 1));
      const amount = async () => (await cached.getObjById(id))?.amount;
      const inCache = async () =>
        (await cache.getE<Stock>('stock', id))?.amount;
      expect(await amount()).toBe(1);
      expect(await inCache()).toBe(1);

      await expect(
        other.transaction(async () => {
          await cached.updateObject(id, { amount: 2 });
          expect(await amount()).toBe(2);
          expect(await inCache()).toBe(1);
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      expect(await amount()).toBe(1);

      await other.transaction(async () => {
        await cached.updateObject(id, { amount: 3 });
        expect(await amount()).toBe(3);
        expect(await inCache()).toBe(1);
      });
      expect(await inCache()).toBeUndefined();
      expect(await amount()).toBe(3);
      await close(other);
    });
  });

  describe('start and updates', () => {
    class Step extends CoreDBUpdate<CoreDBCon<any, any>> {
      private readonly result: () => Promise<boolean>;

      constructor(
        db: CoreDBCon<any, any>,
        useTransaction: boolean,
        result: () => Promise<boolean>,
      ) {
        super('0', '1', db);
        this.useTransaction = useTransaction;
        this.result = result;
      }

      async perform() {
        const db = this.getDb();
        // The table stays if the database cannot undo its creation
        const ifMissing =
          db instanceof CoreSQLCon && db.dialect.transactionalDDL === false
            ? 'IF NOT EXISTS '
            : '';
        await db.runScripts({
          exec: `CREATE TABLE ${ifMissing}${this.table('extra')} (id INT);`,
          param: [],
        });
        return this.result();
      }
    }

    const fail = async () => {
      throw new Error('step failed');
    };

    const update = async (
      name: string,
      useTransaction: boolean,
      result: () => Promise<boolean>,
    ) => {
      const { db } = build(name, '1');
      db.setUpdateChain(new Step(db, useTransaction, result));
      try {
        await db.start();
        return await db.getCurrenDBVersion();
      } finally {
        await db.disconnect();
      }
    };

    const create = async () => {
      const name = nextName();
      const { db } = build(name);
      await db.start();
      return { name, db };
    };

    test('a failed update leaves nothing behind and can be repeated', async () => {
      const { name, db } = await create();
      await expect(update(name, true, fail)).rejects.toThrow('step failed');
      await expect(update(name, true, async () => false)).rejects.toThrow(
        'Updating DB from 0 to 1 failed',
      );
      expect(await db.getCurrenDBVersion()).toBe('0');
      expect(await update(name, true, async () => true)).toBe('1');
      await close(db);
    });

    test('a part with a name runs once', async () => {
      const { name, db } = await create();
      const part = vi.fn();
      class Parts extends CoreDBUpdate<CoreDBCon<any, any>> {
        private readonly result: boolean;

        constructor(con: CoreDBCon<any, any>, result: boolean) {
          super('0', '1', con);
          this.result = result;
          // As if the database had saved the first part
          this.useTransaction = false;
        }

        async perform() {
          await this.once('part', async () => {
            await this.getDb().setConfig(`part-${part.mock.calls.length}`, 'x');
            part();
          });
          return this.result;
        }
      }
      const start = async (result: boolean) => {
        const { db: next } = build(name, '1');
        next.setUpdateChain(new Parts(next, result));
        try {
          await next.start();
        } finally {
          await next.disconnect();
        }
      };
      await expect(start(false)).rejects.toThrow('failed');
      await start(true);
      expect(part).toHaveBeenCalledTimes(1);
      expect(await db.configExist('part-0')).toBe(true);
      expect(await db.configExist('update:0:1:part')).toBe(false);
      await close(db);
    });

    test('an update can do without a transaction', async () => {
      const { name, db } = await create();
      await expect(update(name, false, fail)).rejects.toThrow('step failed');
      const { rows } = await db.queryScript({
        exec: `SELECT * FROM ${db.getSchema().tableName('extra')};`,
        param: [],
      });
      expect(rows).toEqual([]);
      expect(await db.getCurrenDBVersion()).toBe('0');
      await close(db);
    });

    test('a failed prefab is created again with the next start', async () => {
      const name = nextName();
      const init = vi.fn();
      class Prefab extends CoreDBPrefab<any> {
        async initPrefabDB(): Promise<void> {
          await this.setConfig('prefab', 'yes');
          await init();
        }
      }
      const first = new Prefab(build(name).db);
      init.mockRejectedValueOnce(new Error('prefab failed'));
      await expect(first.start()).rejects.toThrow('prefab failed');
      await first.disconnect();

      const { db } = build(name);
      const second = new Prefab(db);
      await second.start();
      expect(init).toHaveBeenCalledTimes(2);
      expect((await second.getConfig('prefab'))?.c_value).toBe('yes');
      expect(
        await second.transaction(async () => second.isInTransaction()),
      ).toBe(true);
      await close(db);
    });
  });
}
