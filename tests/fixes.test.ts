import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  Column,
  CoreCachedFc,
  CoreCryptoClient,
  CoreDBCon,
  CoreDBUpdate,
  CoreEntity,
  CoreKernelModule,
  CoreLoopService,
  Entity,
  type ICoreKernel,
  InMemCache,
  InMemDB,
  XUtil,
} from '../src';
import { TestKernel } from '../src/dev';

@Entity('Item')
class Item extends CoreEntity {
  @Column({ dataType: 'string' })
  name: string;

  @Column({ dataType: 'int' })
  rank: number;

  @Column({ dataType: 'date', canBeNull: true })
  due: Date | null;

  constructor(name = '', rank = 0, due: Date | null = null) {
    super();
    this.name = name;
    this.rank = rank;
    this.due = due;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  setup?: (mod: Mod) => void;

  async initModule(): Promise<void> {
    this.setup?.(this);
  }
}

const temp = mkdtempSync(path.join(tmpdir(), 'glx-core-'));

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

function createKernel() {
  const kernel = new TestKernel(
    'TestKernel',
    'tkernel',
    mkdtempSync(path.join(temp, 'home-')),
  );
  kernel.setBaseModule(new Mod('base', kernel));
  return kernel;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('entities', () => {
  function createDb() {
    const mod = new Mod('items', createKernel());
    const db = new InMemDB(mod);
    return { mod, db };
  }

  test('updateObject and updateObjectBulk check the values', async () => {
    const { db } = createDb();
    const items = db.registerEntity(new Item());
    await items.init();
    const item = await items.createObject(new Item('a', 1));
    const wrong = { rank: 'x' } as any;
    await expect(items.updateObject(item.e_id, wrong)).rejects.toThrow('rank');
    await expect(items.updateObjectBulk([item.e_id], wrong)).rejects.toThrow(
      'rank',
    );
    expect((await items.getObjById(item.e_id))?.rank).toBe(1);
    expect(await items.updateObject(item.e_id, { rank: 2 })).toBe(true);
    expect((await items.getObjById(item.e_id))?.rank).toBe(2);
  });

  test('the cache of the module can be set after the database', async () => {
    const { mod, db } = createDb();
    db.setEntityCache(true);
    const items = db.registerEntity(new Item());
    await items.init();
    const item = await items.createObject(new Item('a', 1));
    expect(await items.getObjById(item.e_id)).toEqual(item);
    const cache = new InMemCache(mod);
    mod.setCache(cache);
    await items.getObjById(item.e_id);
    expect(await cache.getE('item', item.e_id)).toEqual(item);
  });

  test('setEntityCache applies to the entities registered after it', async () => {
    const { mod, db } = createDb();
    mod.setCache(new InMemCache(mod));
    db.setEntityCache(true);
    const cached = db.registerEntity(new Item());
    const excluded = db.registerEntity(new Item(), true);
    db.setEntityCache(false);
    const plain = db.registerEntity(new Item());
    db.setEntityCache(true);
    expect(cached.cache).not.toBeNull();
    expect(excluded.cache).toBeNull();
    expect(plain.cache).toBeNull();
  });

  test('InMemDB sorts by every field and leaves the table as it is', async () => {
    const { db } = createDb();
    const items = db.registerEntity(new Item());
    await items.init();
    const day = (n: number) => new Date(Date.UTC(2026, 0, n));
    await items.createObject(new Item('b', 2, day(2)));
    await items.createObject(new Item('a', 2, null));
    await items.createObject(new Item('c', 1, day(1)));
    const names = async (order: any, limit?: number) =>
      (await items.getObjList({ order, limit })).map((el) => el.name).join('');
    expect(
      await names([
        { key: 'rank', order: 'DESC' },
        { key: 'name', order: 'ASC' },
      ]),
    ).toBe('abc');
    expect(await names([{ key: 'name', order: 'DESC' }], 2)).toBe('cb');
    // NULL last if ascending and first if descending, as in PostgreSQL
    expect(await names([{ key: 'due', order: 'ASC' }])).toBe('cba');
    expect(await names([{ key: 'due', order: 'DESC' }])).toBe('abc');
    await names([{ key: 'e_id', order: 'DESC' }]);
    expect(await names(undefined)).toBe('bac');
  });

  test('InMemDB compares dates', async () => {
    const { db } = createDb();
    const items = db.registerEntity(new Item());
    await items.init();
    const day = (n: number) => new Date(Date.UTC(2026, 0, n));
    await items.createObject(new Item('a', 1, day(1)));
    await items.createObject(new Item('b', 1, day(3)));
    const names = async (due: any) =>
      (await items.getObjList({ search: { due } })).map((el) => el.name);
    expect(await names({ mode: 'greaterThan', value: day(2) })).toEqual(['b']);
    expect(await names({ mode: 'smallerThan', value: day(2) })).toEqual(['a']);
    expect(await names(day(3))).toEqual(['b']);
    expect(await names({ mode: 'in', value: [day(1)] })).toEqual(['a']);
  });

  test('the keys of the core module are cached', async () => {
    const kernel = createKernel();
    await kernel.start();
    const db = kernel.getDb();
    const id = await db.setKey('secret', Buffer.from('iv'), Buffer.from('a'));
    await db.getKey(id);
    const cache = (kernel.getCoreModule() as any).getCache() as InMemCache;
    expect(await cache.getE('g_key', id)).toBeTruthy();
    await kernel.stop();
  });
});

describe('database updates', () => {
  class Step extends CoreDBUpdate<any> {
    constructor(from: string, to: string, db: CoreDBCon<any, any>) {
      super(from, to, db);
    }

    async perform() {
      return true;
    }
  }

  async function start(from: string, to: string, steps: [string, string][]) {
    const db = new InMemDB(new Mod('items', createKernel()));
    await db.setConfig('dbversion', from);
    db.dbVersion = to;
    if (steps.length > 0) {
      db.setUpdateChain(...steps.map(([a, b]) => new Step(a, b, db)));
    }
    await db.start();
    return db.getCurrenDBVersion();
  }

  test('runs all steps up to the current version', async () => {
    const steps: [string, string][] = [
      ['0', '1'],
      ['1', '2'],
    ];
    expect(await start('0', '2', steps)).toBe('2');
    expect(await start('1', '2', steps)).toBe('2');
  });

  test('a missing step stops the start', async () => {
    await expect(start('0', '2', [['1', '2']])).rejects.toThrow('0');
    await expect(start('0', '1', [])).rejects.toThrow('0');
    await expect(start('0', '2', [['0', '1']])).rejects.toThrow('1');
  });
});

describe('modules', () => {
  test('a cycle of dependencies stops the start', async () => {
    const kernel = createKernel();
    kernel.addModule(new Mod('a', kernel, 'b'));
    kernel.addModule(new Mod('b', kernel, 'c'));
    kernel.addModule(new Mod('c', kernel, 'b'));
    await expect(kernel.start()).rejects.toThrow('b => c => b');
  });

  test('a module may be needed by several others', async () => {
    const kernel = createKernel();
    kernel.addModule(new Mod('a', kernel, 'b', 'c'));
    kernel.addModule(new Mod('b', kernel, 'c'));
    kernel.addModule(new Mod('c', kernel));
    expect(await kernel.start()).toBe(true);
    expect(await kernel.stop()).toBe(true);
  }, 15_000);
});

describe('events', () => {
  test('several functions run in order and can be removed', async () => {
    const kernel = createKernel();
    const calls: string[] = [];
    const off = kernel.on('job', async (_, payload) => {
      calls.push(`first ${payload}`);
      return 'first';
    });
    kernel.on('job', async () => {
      calls.push('second');
      return 'second';
    });
    expect(await kernel.triggerEvent('job', 1)).toBe('second');
    off();
    off();
    await kernel.triggerEvent('job');
    expect(calls).toEqual(['first 1', 'second', 'second']);
    expect(await kernel.triggerEvent('unknown')).toBeUndefined();
  });

  test('after an error the other functions still run', async () => {
    const kernel = createKernel();
    const second = vi.fn(async () => true);
    kernel.on('job', async () => {
      throw new Error('broken');
    });
    kernel.on('job', second);
    await expect(kernel.triggerEvent('job')).rejects.toThrow('broken');
    expect(second).toHaveBeenCalledOnce();
  });
});

describe('CoreLoopService', () => {
  class Loop extends CoreLoopService {
    runs = 0;

    constructor(
      private work: (service: Loop) => Promise<void>,
      timeout = 5,
      mod = new Mod('loops', createKernel()),
    ) {
      super('loop', timeout, mod);
    }

    async loop() {
      this.runs += 1;
      await this.work(this);
    }
  }

  test('continues after an error', async () => {
    const service = new Loop(async () => {
      throw new Error('broken');
    });
    await service.start();
    await vi.waitFor(() => expect(service.runs).toBeGreaterThan(2));
    await service.stop();
    const { runs } = service;
    await XUtil.sleep(30);
    expect(service.runs).toBe(runs);
  });

  test('an error after next does not plan a second run', async () => {
    const service = new Loop(async (el) => {
      await el.next();
      await el.next();
      throw new Error('broken');
    }, 60);
    await service.start();
    await XUtil.sleep(100);
    expect(service.runs).toBe(2);
    await service.stop();
  });

  test('stop waits for a running loop, but not forever', async () => {
    let done = false;
    const short = new Loop(async (el) => {
      await XUtil.sleep(100);
      done = true;
      await el.next();
    });
    await short.start();
    await XUtil.sleep(20);
    await short.stop();
    expect(done).toBe(true);
    expect(short.runs).toBe(1);

    const endless = new Loop(() => new Promise(() => {}));
    endless.stopTimeout = 50;
    await endless.start();
    await XUtil.sleep(20);
    await endless.stop();
  });

  test('can be started again after it was stopped', async () => {
    const mod = new Mod('loops', createKernel());
    const service = new Loop((el) => el.next(), 5, mod);
    mod.addService(service);
    await mod.startService('loop');
    await vi.waitFor(() => expect(service.runs).toBeGreaterThan(1));
    await service.stop();
    const { runs } = service;
    await XUtil.sleep(30);
    expect(service.runs).toBe(runs);
    await mod.startService('loop');
    await vi.waitFor(() => expect(service.runs).toBeGreaterThan(runs + 1));
    await service.stop();
  });
});

describe('utils', () => {
  test('CoreCachedFc runs again after an error', async () => {
    const load = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new Error('broken'))
      .mockResolvedValue(1);
    const cached = new CoreCachedFc(1000, load);
    await expect(cached.get()).rejects.toThrow('broken');
    expect(await cached.get()).toBe(1);
    expect(await cached.get()).toBe(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  test('getTimeStamp returns the right minute', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 2, 3, 59, 5));
    expect(XUtil.getTimeStamp()).toBe('2026-01-02 03:59:05');
  });

  test('clientFromPW returns a working client', () => {
    const kernel = createKernel();
    const client = CoreCryptoClient.clientFromPW(kernel, 'password');
    const same = new CoreCryptoClient(
      kernel,
      CoreCryptoClient.fromPW('password'),
    );
    const { enc, iv, auth } = client.encrypt('text');
    expect(same.decrypt(enc, iv, auth)).toBe('text');
  });
});

describe('InMemDB transaction', () => {
  test('runs the function and passes on result and error', async () => {
    const kernel = new TestKernel('TestKernel', 'tkernel', import.meta.dirname);
    const db = new InMemDB(new Mod('items', kernel));
    expect(await db.transaction(async () => 42)).toBe(42);
    await expect(
      db.transaction(async () => {
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    const after = vi.fn(async () => {});
    await db.afterTransaction(after);
    expect(after).toHaveBeenCalledTimes(1);
    expect(db.isInTransaction()).toBe(false);
  });
});

describe('logging', () => {
  test('overrideGlobalConsoleLog passes on console calls once', () => {
    const { log, warn, error } = console;
    const lines: unknown[][] = [];
    console.log = (...args: unknown[]) => lines.push(args);
    try {
      const kernel = new TestKernel('Test', 'test', import.meta.dirname);
      const seen = vi.spyOn(kernel, 'warn');
      (kernel as any).overrideConsole();
      lines.length = 0;
      console.warn('hello', 5);
      expect(seen).toHaveBeenCalledWith('hello', 5);
      expect(lines).toHaveLength(1);
      expect(lines[0][0]).toContain('hello,5');
    } finally {
      Object.assign(console, { log, warn, error });
    }
  });

  test('stop writes the last messages', async () => {
    const kernel = new TestKernel('Test', 'test', import.meta.dirname);
    kernel.setBaseModule(new Mod('base', kernel));
    const flush = vi
      .spyOn(kernel.getLogger(), 'flush')
      .mockImplementation(async () => {
        expect(kernel.getState()).toBe('exited');
      });
    await kernel.stop();
    expect(flush).toHaveBeenCalledOnce();
  });
});
