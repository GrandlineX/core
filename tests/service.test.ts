/* eslint-disable max-classes-per-file */
import { describe, expect, test, vi } from 'vitest';
import {
  CoreKernelModule,
  CoreLoopService,
  CoreService,
  CoreTaskRunner,
  CoreTriggerService,
  type ICoreKernel,
  type OverlapOptions,
  SKIPPED,
  XUtil,
} from '../src';
import { TestKernel } from '../src/dev';

class Mod extends CoreKernelModule<ICoreKernel<any>, null, null, null, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

const createKernel = () =>
  new TestKernel('TestKernel', 'tkernel', import.meta.dirname);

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

  test('goes on without next', async () => {
    const service = new Loop(async () => {});
    await service.start();
    await vi.waitFor(() => expect(service.runs).toBeGreaterThan(3));
    await service.stop();
  });

  test('next at the beginning does not lead to runs at the same time', async () => {
    let active = 0;
    let most = 0;
    const service = new Loop(async (el) => {
      active += 1;
      most = Math.max(most, active);
      await el.next();
      await XUtil.sleep(30);
      active -= 1;
    });
    await service.start();
    await vi.waitFor(() => expect(service.runs).toBeGreaterThan(2));
    await service.stop();
    expect(most).toBe(1);
    expect(active).toBe(0);
  });

  test('stop within loop ends the service', async () => {
    const service = new Loop((el) => el.stop());
    await service.start();
    await XUtil.sleep(50);
    expect(service.runs).toBe(1);
    expect(service.isActive()).toBe(false);
  });

  test('stopService stops it between two runs', async () => {
    const mod = new Mod('loops', createKernel());
    const service = new Loop(async () => {}, 50, mod);
    mod.addService(service);
    await mod.register();
    await vi.waitFor(() => expect(service.runs).toBe(1));
    expect(service.isRunning()).toBe(false);
    expect(await mod.startService('loop')).toBeNull();
    expect(await mod.stopService('loop')).toBe(service);
    await XUtil.sleep(100);
    expect(service.runs).toBe(1);
    expect(await mod.stopService('loop')).toBeNull();
    expect(await mod.startService('loop')).toBe(service);
    await vi.waitFor(() => expect(service.runs).toBeGreaterThan(2));
    await mod.shutdown();
  });

  test('a restart waits for the end of a run that did not stop in time', async () => {
    const mod = new Mod('loops', createKernel());
    let active = 0;
    let most = 0;
    const service = new Loop(
      async () => {
        active += 1;
        most = Math.max(most, active);
        await XUtil.sleep(80);
        active -= 1;
      },
      5,
      mod,
    );
    service.stopTimeout = 5;
    mod.addService(service);
    await mod.startService('loop');
    await vi.waitFor(() => expect(service.runs).toBe(1));
    await mod.stopService('loop');
    await mod.startService('loop');
    await vi.waitFor(() => expect(service.runs).toBeGreaterThan(1));
    service.stopTimeout = 1000;
    await service.stop();
    expect(most).toBe(1);
  });
});

test('stopService works for simple services', async () => {
  const stop = vi.fn(async () => {});
  class Simple extends CoreService {
    start = async () => {};

    stop = stop;
  }
  const mod = new Mod('simple', createKernel());
  mod.addService(new Simple('simple', mod));
  await mod.register();
  expect(await mod.stopService('simple')).not.toBeNull();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(await mod.stopService('simple')).toBeNull();
  await mod.shutdown();
});

describe('CoreTriggerService', () => {
  function create(options?: OverlapOptions) {
    const kernel = createKernel();
    const mod = new Mod('trigger', kernel);
    const state = { active: 0, most: 0, seen: [] as number[] };
    class Trigger extends CoreTriggerService {
      async onTrigger(payload: number) {
        state.active += 1;
        state.most = Math.max(state.most, state.active);
        state.seen.push(payload);
        await XUtil.sleep(20);
        state.active -= 1;
        if (payload < 0) {
          throw new Error('broken');
        }
        return true;
      }
    }
    const service = new Trigger('trigger', 'go', mod, options);
    mod.addService(service);
    const go = (payload: number) => kernel.triggerEvent('go', payload);
    return { mod, service, state, go };
  }

  test('runs at the same time by default', async () => {
    const { state, go } = create();
    expect(await Promise.all([go(1), go(2), go(3)])).toEqual([
      true,
      true,
      true,
    ]);
    expect(state.most).toBe(3);
  });

  test('skip leaves out events, an error does not block it', async () => {
    const { state, go } = create({ overlap: 'skip' });
    const first = go(-1);
    expect(await go(2)).toBe(false);
    await expect(first).rejects.toThrow('broken');
    expect(await go(3)).toBe(true);
    expect(state.seen).toEqual([-1, 3]);
  });

  test('queue runs one after another, also after an error', async () => {
    const { state, go } = create({ overlap: 'queue' });
    const list = await Promise.allSettled([go(1), go(-2), go(3), go(4)]);
    expect(list.map((el) => el.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
      'fulfilled',
    ]);
    expect(state.seen).toEqual([1, -2, 3, 4]);
    expect(state.most).toBe(1);
  });

  test('ignores events while it is stopped', async () => {
    const { mod, state, go } = create({ overlap: 'queue' });
    const first = go(1);
    const waiting = go(2);
    await XUtil.sleep(5);
    expect(await mod.stopService('trigger')).not.toBeNull();
    expect(state.active).toBe(0);
    expect(await first).toBe(true);
    expect(await waiting).toBe(false);
    expect(await go(3)).toBe(false);
    expect(state.seen).toEqual([1]);
    expect(await mod.startService('trigger')).not.toBeNull();
    expect(await go(4)).toBe(true);
  });
});

describe('CoreTaskRunner', () => {
  test('refuses an unknown mode', () => {
    expect(() => new CoreTaskRunner('other' as any)).toThrow('Unknown overlap');
  });

  test('a call that arrives at the end of another one waits for its turn', async () => {
    const runner = new CoreTaskRunner('queue');
    let active = 0;
    let most = 0;
    const work = async () => {
      active += 1;
      most = Math.max(most, active);
      await XUtil.sleep(1);
      active -= 1;
    };
    const list = [runner.run(work), runner.run(work)];
    list.push(list[0].then(() => runner.run(work)));
    await Promise.all(list);
    expect(most).toBe(1);
  });

  test('finish waits only for the given time', async () => {
    const runner = new CoreTaskRunner('skip');
    const long = runner.run(() => XUtil.sleep(100));
    expect(await runner.run(async () => 1)).toBe(SKIPPED);
    expect(await runner.finish(5)).toBe(false);
    expect(await runner.finish(1000)).toBe(true);
    await long;
  });
});
