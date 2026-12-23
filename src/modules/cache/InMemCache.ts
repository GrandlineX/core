import {
  CoreCache,
  decodeCacheValue,
  encodeCacheValue,
  type IEntity,
} from '../../classes';
import type { CacheOptions, ICoreKernelModule } from '../../lib';

interface Entry {
  value: string;
  /** Time in milliseconds, undefined without a limit */
  end?: number;
}

/** Time in milliseconds between two searches for entries that have expired */
const SWEEP = 60_000;

/**
 * Cache in the memory of the process, for values and entities. Values come back as a
 * copy.
 *
 * With `deleteTime` it also clears everything in a fixed interval.
 */
export default class InMemCache extends CoreCache {
  private readonly values = new Map<string, Entry>();

  private readonly entities = new Map<string, Map<string, Entry>>();

  private nextSweep = 0;

  loop: ReturnType<typeof setInterval> | null;

  deleteTime?: number;

  /**
   * @param module the module that uses the cache
   * @param deleteTime time in milliseconds after which everything is cleared, again and
   * again
   */
  constructor(
    module: ICoreKernelModule<any, any, any, any, any>,
    deleteTime?: number,
  ) {
    super(`inMemCache`, module);
    this.loop = null;
    this.deleteTime = deleteTime;
    this.flash = this.flash.bind(this);
  }

  async clearAll(): Promise<void> {
    this.forgetLoads();
    this.values.clear();
  }

  async clearAllE(className: string): Promise<void> {
    this.entities.delete(className);
  }

  async delete(key: string): Promise<void> {
    this.forgetLoads(key);
    this.values.delete(key);
  }

  async deleteE(className: string, e_id: string): Promise<boolean> {
    this.entities.get(className)?.delete(e_id);
    return true;
  }

  async exist(key: string): Promise<boolean> {
    return InMemCache.read(this.values, key) !== null;
  }

  async get<T = any>(key: string): Promise<T | null> {
    const text = InMemCache.read(this.values, key);
    return text === null ? null : decodeCacheValue<T>(text);
  }

  async getE<E extends IEntity>(
    className: string,
    e_id: string,
  ): Promise<E | null> {
    const text = InMemCache.read(this.entities.get(className), e_id);
    return text === null ? null : decodeCacheValue<E>(text);
  }

  async set(
    key: string,
    val: unknown,
    options: CacheOptions = {},
  ): Promise<void> {
    const entry = InMemCache.entry(val, options);
    this.sweep();
    this.forgetLoads(key);
    this.values.set(key, entry);
  }

  async setE<E extends IEntity>(
    className: string,
    val: E,
    options: CacheOptions = {},
  ): Promise<void> {
    const entry = InMemCache.entry(val, options);
    this.sweep();
    const list = this.entities.get(className) ?? new Map<string, Entry>();
    this.entities.set(className, list);
    list.set(val.e_id, entry);
  }

  flash() {
    this.debug(`Clear cache:${this.channel}`);
    this.forgetLoads();
    this.values.clear();
    this.entities.clear();
  }

  async start(): Promise<void> {
    if (this.deleteTime) {
      this.loop = setInterval(this.flash, this.deleteTime);
    }
    this.debug(`Init cache:${this.channel}`);
  }

  async stop(): Promise<void> {
    if (this.loop) {
      clearInterval(this.loop);
      this.loop = null;
    }
    this.flash();
  }

  protected async scopeKey(name: string, key: string): Promise<string> {
    return this.scopePrefix(name) + key;
  }

  protected async clearScope(name: string): Promise<void> {
    const prefix = this.scopePrefix(name);
    this.forgetLoads(prefix, true);
    for (const key of this.values.keys()) {
      if (key.startsWith(prefix)) {
        this.values.delete(key);
      }
    }
  }

  /** Remove expired entries, also those that nobody reads any more */
  private sweep() {
    const now = Date.now();
    if (now < this.nextSweep) {
      return;
    }
    this.nextSweep = now + SWEEP;
    for (const list of [this.values, ...this.entities.values()]) {
      for (const key of list.keys()) {
        InMemCache.read(list, key);
      }
    }
  }

  private static entry(value: unknown, options: CacheOptions): Entry {
    const ttl = CoreCache.getTtl(options);
    return {
      value: encodeCacheValue(value),
      end: ttl === undefined ? undefined : Date.now() + ttl,
    };
  }

  private static read(
    list: Map<string, Entry> | undefined,
    key: string,
  ): string | null {
    const entry = list?.get(key);
    if (!entry) {
      return null;
    }
    if (entry.end !== undefined && entry.end <= Date.now()) {
      list!.delete(key);
      return null;
    }
    return entry.value;
  }
}
