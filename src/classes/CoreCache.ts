import { randomUUID } from 'crypto';
import type {
  CacheOptions,
  CacheScope,
  ICoreCache,
  ICoreClient,
  ICoreKernel,
  ICoreKernelModule,
  ICorePresenter,
  IDataBase,
} from '../lib';
import CoreElement from './CoreElement';
import type { IEntity } from './annotation';
import { decodeCacheValue, encodeCacheValue } from './cacheValue';

interface Loading {
  result: Promise<string | null>;
}

/**
 * Abstract base class that defines the API for cache implementations within the core framework.
 *
 * The cache is identified by a unique channel and module name. Concrete subclasses
 * must provide the storage logic for all abstract methods.
 *
 * @template K - Type of the kernel that must extend {@link ICoreKernel}.
 * @template T - Type of the database, which can be {@link IDataBase} or `null`.
 * @template P - Type of the client, which can be {@link ICoreClient} or `null`.
 * @template C - Type of the cache, which can be {@link ICoreCache} or `null`.
 * @template E - Type of the presenter, which can be {@link ICorePresenter} or `null`.
 */
export default abstract class CoreCache<
    K extends ICoreKernel<any> = ICoreKernel<any>,
    T extends IDataBase<any, any> | null = any,
    P extends ICoreClient | null = any,
    C extends ICoreCache | null = any,
    E extends ICorePresenter<any> | null = any,
  >
  extends CoreElement<K, T, P, C, E>
  implements ICoreCache<K, T, P, C, E>
{
  constructor(
    channel: string,
    module: ICoreKernelModule<any, any, any, any, any>,
  ) {
    super(`cache-${channel}-${module.getName()}`, module);
  }

  /** Values that are loading right now, see {@link getOrSet} */
  private readonly loading = new Map<string, Loading>();

  abstract start(): Promise<void>;

  abstract stop(): Promise<void>;

  /** Store a value, see {@link CacheOptions} for its lifetime */
  abstract set(
    key: string,
    val: unknown,
    options?: CacheOptions,
  ): Promise<void>;

  /** Get a copy of a value, or null */
  abstract get<V = any>(key: string): Promise<V | null>;

  abstract delete(key: string): Promise<void>;

  abstract clearAll(): Promise<void>;

  abstract exist(key: string): Promise<boolean>;

  abstract clearAllE(className: string): Promise<void>;

  abstract deleteE(className: string, e_id: string): Promise<boolean>;

  abstract getE<R extends IEntity>(
    className: string,
    e_id: string,
  ): Promise<R | null>;

  abstract setE<R extends IEntity>(
    className: string,
    val: R,
    options?: CacheOptions,
  ): Promise<void>;

  /**
   * Get a value, or load and store it if it is missing. Several calls at the same time
   * load it once per process. An error is passed on, `null` and `undefined` are not
   * stored.
   */
  async getOrSet<V>(
    key: string,
    load: () => Promise<V> | V,
    options?: CacheOptions,
  ): Promise<V> {
    CoreCache.getTtl(options);
    const known = await this.get<V>(key);
    if (known !== null) {
      return known;
    }
    let current = this.loading.get(key);
    if (!current) {
      current = { result: Promise.resolve(null) };
      this.loading.set(key, current);
      current.result = this.load(key, current, load, options);
    }
    const text = await current.result;
    // A copy for each call
    return (text === null ? null : decodeCacheValue<V>(text)) as V;
  }

  private async load(
    key: string,
    current: Loading,
    load: () => unknown,
    options?: CacheOptions,
  ): Promise<string | null> {
    try {
      const value = await load();
      if (value === null || value === undefined) {
        return null;
      }
      const text = encodeCacheValue(value);
      // Not if it was changed or deleted in the meantime
      if (this.loading.get(key) === current) {
        await this.set(key, value, options);
      }
      return text;
    } finally {
      if (this.loading.get(key) === current) {
        this.loading.delete(key);
      }
    }
  }

  /** A part of the cache with keys of its own that can be cleared separately */
  scope(name: string): CacheScope {
    const at = (key: string) => this.scopeKey(name, key);
    return {
      get: async (key) => this.get(await at(key)),
      set: async (key, val, options) => this.set(await at(key), val, options),
      getOrSet: async (key, load, options) =>
        this.getOrSet(await at(key), load, options),
      delete: async (key) => this.delete(await at(key)),
      exist: async (key) => this.exist(await at(key)),
      clear: () => this.clearScope(name),
    };
  }

  /** Lifetime in milliseconds, undefined without a limit */
  static getTtl({ ttl }: CacheOptions = {}): number | undefined {
    if (ttl === undefined) {
      return undefined;
    }
    if (typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl <= 0) {
      throw new Error(`Invalid lifetime of a cache entry: ${ttl}`);
    }
    return Math.max(1, Math.round(ttl * 1000));
  }

  /**
   * Call this if a value is changed or deleted. What {@link getOrSet} is loading at
   * that moment may be outdated and is not stored.
   * @param key all keys without it
   * @param isPrefix all keys that start with it
   */
  protected forgetLoads(key = '', isPrefix = key === ''): void {
    if (!isPrefix) {
      this.loading.delete(key);
      return;
    }
    for (const el of this.loading.keys()) {
      if (el.startsWith(key)) {
        this.loading.delete(el);
      }
    }
  }

  // eslint-disable-next-line class-methods-use-this
  protected scopePrefix(name: string): string {
    return `scope:${encodeURIComponent(name)}:`;
  }

  /**
   * Key of a value in a scope. It contains a version, {@link clearScope} changes it.
   * That works with every cache, but values without a lifetime stay behind. Replace
   * both functions if the cache can delete them.
   */
  protected async scopeKey(name: string, key: string): Promise<string> {
    const prefix = this.scopePrefix(name);
    let version = await this.get<string>(`${prefix}version`);
    if (version === null) {
      version = randomUUID();
      await this.set(`${prefix}version`, version);
    }
    return `${prefix}${version}:${key}`;
  }

  protected async clearScope(name: string): Promise<void> {
    await this.set(`${this.scopePrefix(name)}version`, randomUUID());
  }
}
