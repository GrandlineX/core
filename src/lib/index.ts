import CoreLogger from '../classes/CoreLogger';
import type {
  ColumnPropMap,
  EntityConfig,
  EOrderBy,
  EProperties,
  EUpDateProperties,
  IEntity,
} from '../classes/annotation';
import GKey from '../database/entity/GKey';
import type { EnvKey, StoreItem } from '../modules/env/Global';
import CoreKernelExtension from '../classes/CoreKernelExtension';
import CoreEntity from '../classes/CoreEntity';
import type CoreEntityWrapper from '../classes/CoreEntityWrapper';
import type { QuerySpec, SubQuery } from '../classes/query';

export type ICoreModule = ICoreKernelModule<
  ICoreKernel<any>,
  ICoreDb,
  any,
  any,
  any
>;
export interface ICoreDb extends IDataBase<any, any, any> {
  getKey(e_id: string): Promise<GKey | null>;
  setKey(secret: string, iv: Buffer, auth: Buffer): Promise<string>;
  deleteKey(e_id: string): Promise<void>;
}

export interface ICoreEntityMetaInterface {
  key: string;
  meta: ColumnPropMap<any>;
}
export interface ICoreEntityHandler<C extends ICoreCache | null = any>
  extends ILogChannel {
  getEntityMeta(): ICoreEntityMetaInterface[];

  getCache(): C | null;

  /** True if the current code runs in a transaction */
  isInTransaction?(): boolean;

  /** Run a function as soon as the current transaction is over */
  afterTransaction?(fn: () => Promise<void>): Promise<void>;

  /** Called after rows were deleted, the database may have changed others with them */
  clearDependents?(tableName: string): Promise<void>;

  createEntity<E extends IEntity>(
    config: EntityConfig<E>,
    entity: EProperties<E>,
  ): Promise<E>;

  updateEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string,
    entity: EUpDateProperties<E>,
  ): Promise<boolean>;

  updateBulkEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
    entity: EUpDateProperties<E>,
  ): Promise<boolean>;

  getEntityById<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string,
  ): Promise<E | null>;

  getEntityBulkById<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
  ): Promise<E[]>;

  deleteEntityById(className: string, e_id: string): Promise<boolean>;

  deleteEntityBulkById(className: string, e_id: string[]): Promise<boolean>;

  getEntityList<E extends IEntity>(query: QueryInterface<E>): Promise<E[]>;

  countEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search?: QInterfaceSearch<E>,
  ): Promise<number>;

  findEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<E | null>;

  /** Create several objects, all or none */
  createEntities<E extends IEntity>(
    config: EntityConfig<E>,
    entities: E[],
  ): Promise<E[]>;

  /** Change all objects that match, and return their number */
  updateWhere<E extends IEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
    entity: EUpDateProperties<E>,
  ): Promise<number>;

  /** Delete all objects that match, and return their number */
  deleteWhere<E extends IEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<number>;

  /**
   * Create an object, or change the one with the same values in the unique fields.
   * Returns null if the database cannot do it in one step.
   */
  upsertEntity<E extends IEntity>(
    config: EntityConfig<E>,
    unique: (keyof E)[],
    entity: E,
  ): Promise<E | null>;

  /** Add to a number and return the result, or null without such an object */
  incrementEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string,
    field: keyof E,
    by: number,
  ): Promise<number | null>;

  /** Run a query of an entity wrapper */
  runQuery(spec: QuerySpec): Promise<any[]>;

  /** Number of rows of a query */
  countQuery(spec: QuerySpec): Promise<number>;

  initEntity<E extends IEntity>(className: string, entity: E): Promise<boolean>;
  registerEntity<E extends CoreEntity>(
    ent: E,
    options?: EntityOptions | boolean,
  ): CoreEntityWrapper<E>;

  populate<E extends CoreEntity, EK extends keyof E, R extends CoreEntity>(
    entity: E,
    field: EK,
  ): Promise<PopulatedResult<E, EK, R>>;
  populateMany<E extends CoreEntity, EK extends keyof E, R extends CoreEntity>(
    entity: E[],
    field: EK,
  ): Promise<PopulatedResult<E, EK, R>[]>;
}

/**
 * Event:
 * - pre = executed before modules load
 * - load = executed before modules load except the core module
 * - load = executed after the core and before the base module load
 * - start = executed after modules load
 * - stop = executed before modules stopped
 */
export type KernelEvent =
  | 'pre'
  | 'core-load'
  | 'load'
  | 'start'
  | 'stop'
  | string;

export enum BridgeState {
  'init',
  'ready',
  'end',
}

export type ServiceStates = 'INIT' | 'RUNNING' | 'SLEEPING';

export interface CacheOptions {
  /** Lifetime in seconds. Without it the value stays until it is deleted. */
  ttl?: number;
}

/** A part of a cache, see `scope` of {@link ICoreCache} */
export interface CacheScope {
  get<V = any>(key: string): Promise<V | null>;

  set(key: string, val: unknown, options?: CacheOptions): Promise<void>;

  getOrSet<V>(
    key: string,
    load: () => Promise<V> | V,
    options?: CacheOptions,
  ): Promise<V>;

  delete(key: string): Promise<void>;

  exist(key: string): Promise<boolean>;

  /** Delete all values of this scope */
  clear(): Promise<void>;
}

export interface EntityOptions {
  /**
   * Turn the cache on or off for this entity, or give its entries a lifetime. Without it
   * the setting of the connection applies, see `setEntityCache`.
   */
  cache?: boolean | CacheOptions;
}

export interface ICoreCache<
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  K extends ICoreKernel<any> = ICoreKernel<any>,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  T extends IDataBase<any> | null = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  P extends ICoreClient | null = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  C extends ICoreCache | null = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  E extends ICorePresenter<any> | null = any,
> {
  start(): Promise<void>;

  /** Store any value that is not null, see {@link CacheOptions} for its lifetime */
  set(key: string, val: unknown, options?: CacheOptions): Promise<void>;

  /** Get a copy of a value, or null */
  get<V = any>(key: string): Promise<V | null>;

  /** Get a value, or load and store it if it is missing */
  getOrSet<V>(
    key: string,
    load: () => Promise<V> | V,
    options?: CacheOptions,
  ): Promise<V>;

  /** A part of the cache with keys of its own that can be cleared separately */
  scope(name: string): CacheScope;

  delete(key: string): Promise<void>;

  clearAll(): Promise<void>;

  exist(key: string): Promise<boolean>;

  setE<R extends IEntity>(
    className: string,
    val: R,
    options?: CacheOptions,
  ): Promise<void>;

  getE<R extends IEntity>(className: string, e_id: string): Promise<R | null>;

  deleteE(className: string, e_id: string): Promise<boolean>;

  clearAllE(className: string): Promise<void>;

  stop(): Promise<void>;
}

export interface ICoreCClient {
  encrypt(message: string): {
    auth: Buffer;
    iv: Buffer;
    enc: string;
  };

  decrypt(enc: string, iv: Buffer, authTag: Buffer): string;

  isValid(): boolean;

  generateSecureToken(length: number): Promise<string>;

  getHash(seed: string, val: string): string;

  keyStoreSave(data: string): Promise<string>;

  keyStoreLoad(e_id: string): Promise<string | null>;

  getUUID(): string;

  timeSavePWValidation(content: string, validator: string): boolean;
}

export interface ICoreKernel<
  X extends ICoreCClient,
  Y extends ICoreKernelModule<any, any, any, any, any> = ICoreAnyModule,
> extends ILogChannel,
    IHaveLogger {
  start(): Promise<boolean>;

  stop(): Promise<boolean>;

  setState(message: string): void;

  getState(): string;

  getAppCode(): string;

  getAppName(): string;

  setCryptoClient(crypto: X | null): void;

  getCryptoClient(): X | null;

  hasCryptoClient(): boolean;

  triggerEvent<A = any>(trigger: KernelEvent, payload?: A): Promise<unknown>;

  on<A = any>(
    event: KernelEvent,
    callback: (ik: ICoreKernel<X>, payload?: A) => Promise<unknown>,
  ): () => void;

  getDb(): ICoreDb;

  addModule(module: ICoreAnyModule): void;

  getModule(): Y;

  setBaseModule(module: Y): void;

  getCoreModule(): ICoreModule;

  getChildModule<T extends ICoreAnyModule = ICoreAnyModule>(modName: string): T;

  getOffline(): boolean;

  setOffline(mode: boolean): void;

  getDevMode(): boolean;

  setDevMode(mode: boolean): void;

  getConfigStore(): IStore;

  getActionList(full?: boolean): ICoreAction[];

  getServiceList(full?: boolean): ICoreService[];

  addExtension(name: string, ext: CoreKernelExtension): void;

  getExtension<A extends CoreKernelExtension>(name: string): A;
}

export type ICoreClient = ICoreElement;
export type ICoreAnyModule = ICoreKernelModule<any, any, any, any, any>;
export interface ICoreKernelModule<
  K extends ICoreKernel<any>,
  T extends IDataBase<any> | null,
  P extends ICoreClient | null,
  C extends ICoreCache | null,
  E extends ICorePresenter<any> | null,
> extends ILogChannel,
    IHaveLogger {
  addSrcBridge(bridge: ICoreBridge): void;

  addTarBridge(bridge: ICoreBridge): void;

  getBridges(): ICoreBridge[];

  getDependencyList(): string[];

  register(action?: KernelEvent): Promise<void>;

  shutdown(): Promise<void>;

  start(): Promise<void>;

  final(): Promise<void>;

  startup(): Promise<void>;

  beforeServiceStart(): Promise<void>;

  addAction(...action: ICoreAction[]): void;

  addService(...service: ICoreService[]): void;

  getServiceList(): ICoreService[];

  stopService(name: string): Promise<ICoreService | null>;

  startService(name: string): Promise<ICoreService | null>;

  getActionList(): ICoreAction[];

  getKernel(): K;

  getDb(): T;

  setDb(db: T): void;

  hasDb(): boolean;

  getClient(): P;

  setClient(client: P): void;

  hasClient(): boolean;

  getPresenter(): E;

  setPresenter(presenter: E): void;

  hasPresenter(): boolean;

  getCache(): C;

  setCache(cache: C): void;

  hasCache(): boolean;

  getBridgeModule<M extends ICoreAnyModule>(name: string): M;
}

export interface ICorePresenter<
  A,
  K extends ICoreKernel<any> = ICoreKernel<any>,
  T extends IDataBase<any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  E extends ICorePresenter<any> | null = any,
> extends ICoreElement<K, T, P, C, E> {
  start(): Promise<boolean>;

  stop(): Promise<boolean>;

  getApp(): A;
}

export interface ICoreElement<
  K extends ICoreKernel<any> = ICoreKernel<any>,
  T extends IDataBase<any, any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  E extends ICorePresenter<any> | null = any,
> extends ILogChannel {
  getKernel(): ICoreKernel<any>;
  getModule(): ICoreKernelModule<K, T, P, C, E>;
  getConfigStore(): IStore;
  getCClient<X extends ICoreCClient>(): X;
}

export interface ICoreAction<
  K extends ICoreKernel<any> = ICoreKernel<any>,
  T extends IDataBase<any, any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  E extends ICorePresenter<any> | null = any,
> extends ICoreElement<K, T, P, C, E> {
  register(): void;
}

export interface ICoreService<
  K extends ICoreKernel<any> = ICoreKernel<any>,
  T extends IDataBase<any, any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  E extends ICorePresenter<any> | null = any,
> extends ICoreElement<K, T, P, C, E> {
  start(): Promise<any>;

  stop(): Promise<any>;
}

export interface ICoreBridge {
  connect(): void;

  setState(state: BridgeState): void;

  waitForState(state: BridgeState): Promise<boolean>;

  getTarget(): ICoreAnyModule;
}

export type WorkLoad<T> = Promise<T>[];

export interface ILogChannel {
  log(...ags: unknown[]): void;

  debug(...ags: unknown[]): void;

  info(...ags: unknown[]): void;

  error(...ags: unknown[]): void;

  warn(...ags: unknown[]): void;

  verbose(...ags: unknown[]): void;

  lError(message: string): Error;

  getName(): string;
}

export interface ConfigType {
  c_key: string;
  c_value: string;
}

export interface RawQuery {
  exec: string;
  param: any[];
}

export interface RawQueryResult<R, M = any> {
  rows: R[];
  meta: M;
}

export interface IBaseDBUpdate {
  update(): Promise<boolean>;

  perform(): Promise<boolean>;

  updateNext(): Promise<boolean>;

  setNext(db: IBaseDBUpdate): void;

  find(version: string): IBaseDBUpdate | null;

  getDb(): IDataBase<any, any, any>;

  getSource(): string;
}

export interface IDataBase<
  D,
  R = any,
  M = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  K extends ICoreKernel<any> = ICoreKernel<any>,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  X extends IDataBase<any, any, any> | null = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  Y extends ICorePresenter<any> | null = any,
> extends ICoreDB,
    ICoreEntityHandler<C> {
  initNewDB(): Promise<void>;

  getRawDBObject(): D | null;

  configExist(key: string): Promise<boolean>;

  setConfig(key: string, value: string): Promise<boolean>;

  removeConfig(key: string): Promise<void>;

  getConfig(key: string): Promise<ConfigType | undefined>;

  runScripts(...list: RawQuery[]): Promise<R[]>;

  queryScript<E>(query: RawQuery): Promise<RawQueryResult<E, M>>;

  /**
   * Run a function in a transaction. All calls within belong to it, also those of the
   * entity wrappers. An error undoes all changes and is passed on.
   */
  transaction<T>(fn: () => Promise<T>): Promise<T>;

  canUpdate(): Promise<boolean>;

  getCurrenDBVersion(): Promise<string>;

  update(): Promise<boolean>;
}

/**
 * Don't use this interface use {IDataBase} instead
 * @see  IDataBase
 */
export interface ICoreDB extends ILogChannel {
  setUpdateChain(chain: IBaseDBUpdate): void;

  start(): Promise<void>;

  isConnected(): boolean;

  disconnect(): Promise<boolean>;

  setConnected(): void;

  connect(): Promise<boolean>;
}

export interface IHaveLogger {
  getLogger: () => CoreLogger;
}

export interface IStore {
  clear(): void;
  get(key: EnvKey): string | undefined;
  has(key: EnvKey): boolean;
  set(key: EnvKey, value: StoreItem): void;
  delete(key: EnvKey): boolean;
  setBulk(...list: [EnvKey, StoreItem][]): void;
  getBulk(...list: [EnvKey, string?][]): StoreItem[];
  gf(folder: string): string;
}

export type QInterfaceSearchSimple<E, P extends keyof E> = E[P];
export type QInterfaceSearchAdvanced<E, P extends keyof E> =
  | {
      value: E[P];
      mode:
        | 'equals'
        | 'not'
        | 'like'
        | 'startsWith'
        | 'endsWith'
        | 'smallerThan'
        | 'greaterThan'
        | 'smallerOrEqual'
        | 'greaterOrEqual';
    }
  | { value: E[P][] | SubQuery<E[P] | null>; mode: 'in' | 'notIn' }
  | { value: [E[P], E[P]]; mode: 'between' }
  | { mode: 'isNull' | 'isNotNull' };

export type QInterfaceSearchField<E, P extends keyof E> =
  | QInterfaceSearchSimple<E, P>
  | QInterfaceSearchAdvanced<E, P>
  | QInterfaceSearchAdvanced<E, P>[];

const fieldModes = [
  'equals',
  'not',
  'like',
  'startsWith',
  'endsWith',
  'smallerThan',
  'greaterThan',
  'smallerOrEqual',
  'greaterOrEqual',
  'in',
  'notIn',
  'between',
  'isNull',
  'isNotNull',
];

export function isQInterfaceSearchAdvanced<E, P extends keyof E>(
  field: QInterfaceSearchField<E, P>,
): field is QInterfaceSearchAdvanced<E, P> {
  return (
    typeof field === 'object' &&
    field !== null &&
    !Array.isArray(field) &&
    'mode' in field &&
    fieldModes.includes((field as { mode: string }).mode)
  );
}

export function isQInterfaceSearchAdvancedArr<E, P extends keyof E>(
  field: QInterfaceSearchField<E, P>,
): field is QInterfaceSearchAdvanced<E, P>[] {
  if (!Array.isArray(field)) {
    return false;
  }
  return field.every((e) => isQInterfaceSearchAdvanced(e));
}

export type QInterfaceSearch<E> = {
  [P in keyof E]?: QInterfaceSearchField<E, P>;
} & {
  /** At least one of them has to match */
  $or?: QInterfaceSearch<E>[];
};

export interface QInterface<E> {
  limit?: number;
  offset?: number;
  search?: QInterfaceSearch<E>;
  order?: EOrderBy<E>;
}

export interface QueryInterface<E> extends QInterface<E> {
  config: EntityConfig<E>;
}
export type FindOrCreateResult<E> = { entity: E; created: boolean };

export type PopulatedResult<
  A extends CoreEntity,
  K extends keyof A,
  B extends CoreEntity,
> = Omit<A, K> & Record<K, B>;
