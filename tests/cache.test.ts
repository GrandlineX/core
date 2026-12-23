import { afterEach, describe, expect, test, vi } from 'vitest';
import { CoreCache, CoreModule, InMemCache, InMemDB } from '../src';
import { TestKernel, TestLib } from '../src/dev';

const kernel = new TestKernel('TestKernel', 'tkernel', __dirname);

TestLib.testCache({ kernel, create: (mod) => new InMemCache(mod) });

/** Only the functions that a cache needs, scopes are those of the base class */
class SmallCache extends InMemCache {
  protected scopeKey(name: string, key: string) {
    return CoreCache.prototype['scopeKey'].call(this, name, key);
  }

  protected clearScope(name: string) {
    return CoreCache.prototype['clearScope'].call(this, name);
  }
}

describe('base class', () => {
  TestLib.testCache({ kernel, create: (mod) => new SmallCache(mod) });
});

const testModule = new CoreModule(kernel, (mod) => new InMemDB(mod));

describe('InMemCache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('expired values do not stay in memory', async () => {
    vi.useFakeTimers();
    const cache = new InMemCache(testModule);
    for (let i = 0; i < 10; i += 1) {
      await cache.set(`${i}`, i, { ttl: 1 });
    }
    vi.advanceTimersByTime(61_000);
    await cache.set('new', 1);
    expect((cache as any).values.size).toBe(1);
  });

  test('deleteTime clears everything', async () => {
    vi.useFakeTimers();
    const cache = new InMemCache(testModule, 1000);
    await cache.start();
    await cache.set('a', 1);
    await cache.setE('x', { e_id: '1' });
    vi.advanceTimersByTime(1000);
    expect(await cache.get('a')).toBeNull();
    expect(await cache.getE('x', '1')).toBeNull();
    await cache.stop();
  });
});
