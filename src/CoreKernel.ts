import type {
  ICoreAction,
  ICoreAnyModule,
  ICoreCClient,
  ICoreDb,
  ICoreKernel,
  ICoreKernelModule,
  ICoreModule,
  ICoreService,
  IHaveLogger,
  IStore,
  KernelEvent,
} from './lib';

import initHandler from './utils/initHandler';
import { CMap, CoreLogChannel, CoreLogger } from './classes';

import {
  DefaultLogger,
  EnvStore,
  type EnvStoreCProps,
  InMemDB,
  StoreGlobal,
} from './modules';
import CoreModule from './CoreModule';
import { XUtil } from './utils';
import CoreKernelExtension from './classes/CoreKernelExtension';

/**
 *  Core Kernel class
 * @typeParam X Type of Crypto client.
 * ```typescript
 * // Default use
 * class Kernel extends CoreKernel<any> {
 * constructor() {
 *   super({ appName: 'TestName', appCode: 'testcode' });
 *  }
 * }
 * const kernel = new Kernel();
 * kernel.start();
 * ```
 */

export type GlobalFolder = {
  storeKey: string;
  base: 'root' | 'config';
  folderName: string;
};
/**
 * Configuration options for initializing the CoreKernel instance.
 * Combines application identification and behavior settings with extended environment store properties, while excluding log and appName fields.
 */
export type CoreKernelProps = {
  appName: string;
  appCode: string;
  folderCreateSkip?: boolean;
  logger?: (kernel: CoreKernel<any>) => CoreLogger;
  // Override the globalThis console log with the internal logger
  overrideGlobalConsoleLog?: boolean;
} & Omit<EnvStoreCProps, 'log' | 'appName'>;
/**
 * Abstract base class that implements the core kernel functionality.
 *
 * Provides a foundation for registering modules, handling lifecycle
 * events, managing configuration, logging, and cryptographic
 * operations.  Concrete kernels should extend this class, supply a
 * specific base module via {@link setBaseModule}, and optionally
 * customize behaviour.
 *
 * The kernel is generic over a cryptographic client type {@link ICoreCClient}
 * and a base module type {@link ICoreKernelModule}.  It extends
 * {@link CoreLogChannel} and implements {@link ICoreKernel} and
 * {@link IHaveLogger}.
 *
 * @template X - Type of the global crypto client.
 * @template Y - Type of the base kernel module, defaults to
 *              {@link ICoreAnyModule}.
 * @param {CoreKernelProps} options - Configuration options for the kernel.
 */
export default abstract class CoreKernel<
    X extends ICoreCClient,
    Y extends ICoreAnyModule = ICoreAnyModule,
  >
  extends CoreLogChannel
  implements ICoreKernel<X>, IHaveLogger
{
  protected devMode: boolean;

  protected appCode: string;

  protected appName: string;

  protected appVersion: string;

  protected cryptoClient: X | null;

  protected state: any = null;

  protected moduleList: ICoreAnyModule[];

  protected coreModule: ICoreModule;

  protected kernelModule: Y | null;

  protected offline: boolean;

  protected updateSkip: boolean;

  protected folderCreateSkip: boolean;

  protected globalFolderKeys: string[];

  protected envStore: IStore;

  protected eventMap: Map<
    string,
    ((kernel: CoreKernel<X>, payload?: any) => Promise<unknown>)[]
  >;

  protected extension: CMap<string, CoreKernelExtension>;

  protected globalLogger: CoreLogger;

  /**
   * Default Constructor
   * - appName: string - AppName
   * - appCode: string - AppCode only lower case letters
   * - pathOverride: string - Path to config folder [optional]
   * > Default path is ${HOME}/AppName or ${HOME}/Library/AppName (osx)
   * - logger: CoreLogger {@link CoreLogger} [optional]
   * @param options Kernel options
   */
  protected constructor(options: CoreKernelProps) {
    const {
      appCode,
      appName,
      folderCreateSkip,
      logger,
      overrideGlobalConsoleLog,
      globalFolder,
    } = options;
    super('kernel', null);
    this.appName = appName;
    this.devMode = false;
    this.appCode = appCode;
    this.cryptoClient = null;
    this.moduleList = [];
    this.offline = false;
    this.folderCreateSkip = folderCreateSkip ?? false;
    this.updateSkip = false;
    this.appVersion = 'noVersion';
    this.triggerEvent = this.triggerEvent.bind(this);
    this.extension = new CMap<string, CoreKernelExtension>();
    this.eventMap = new Map();

    this.envStore = new EnvStore({
      ...options,
      log: this,
      appName: this.getAppName(),
    });
    if (logger === undefined) {
      this.globalLogger = new DefaultLogger();
    } else {
      this.globalLogger = logger(this);
    }
    this.setLogger(this.globalLogger);
    const log = this.envStore.get(StoreGlobal.GLOBAL_LOG_LEVEL);
    if (log) {
      this.globalLogger.setLogLevel(log);
    }

    if (overrideGlobalConsoleLog) {
      this.overrideConsole();
    }

    this.globalFolderKeys =
      globalFolder?.map(
        ({ storeKey }) => `GLOBAL_FOLDER_${storeKey.toUpperCase()}`,
      ) || [];

    this.coreModule = new CoreModule(this, (mod) => new InMemDB(mod));
    this.kernelModule = null;
    this.setState('init');
  }

  /**
   * get core kernel module
   */
  getCoreModule(): ICoreModule {
    return this.coreModule;
  }

  /**
   * get base kernel module
   */
  getModule(): Y {
    if (this.kernelModule) {
      return this.kernelModule;
    }
    throw this.lError('No Base module found');
  }

  /**
   * get global logger
   */
  getLogger(): CoreLogger {
    return this.globalLogger;
  }

  /** Loggers write to the console themselves, these calls go to the original functions */
  private overrideConsole() {
    let isLogging = false;
    (['log', 'warn', 'error'] as const).forEach((name) => {
      const original = globalThis.console[name];
      globalThis.console[name] = (...args: unknown[]) => {
        if (isLogging) {
          original(...args);
          return;
        }
        isLogging = true;
        try {
          this[name](...args);
        } finally {
          isLogging = false;
        }
      };
    });
  }

  /**
   * get app name
   */
  getAppName(): string {
    return this.appName;
  }

  /**
   * get app code
   */
  getAppCode(): string {
    return this.appCode;
  }

  /**
   * startup kernel
   */
  public async start(): Promise<boolean> {
    this.startUpInfo();
    this.debug('Run startup script');
    this.preloadSetup();
    await this.triggerEvent('pre');
    this.info('Startup script complete');
    this.debug('Run launcher');
    await this.startUp();
    this.setState('running');
    return true;
  }

  /**
   * Runs all functions of an event one after another, in the order they were
   * added. If one fails, the others still run, then the first error is thrown.
   * @see KernelEvent
   * @param event
   * @param payload passed to every function
   * @returns the result of the last function
   */
  async triggerEvent<A = any>(
    event: KernelEvent,
    payload?: A,
  ): Promise<unknown> {
    const list = this.eventMap.get(event);
    if (!list?.length) {
      this.debug(`Trigger not implemented. [${event}]`);
      return undefined;
    }
    let result: unknown;
    const errors: unknown[] = [];
    for (const fc of [...list]) {
      try {
        result = await fc(this, payload);
      } catch (e) {
        errors.push(e);
        if (list.length > 1) {
          this.error(`Error in event [${event}]`, e);
        }
      }
    }
    if (errors.length > 0) {
      throw errors[0];
    }
    return result;
  }

  /**
   * Adds a function to an event. Functions added before are kept.
   * @see KernelEvent
   * @param event
   * @param callback
   * @returns a function that removes the callback again
   */
  on<A = any>(
    event: KernelEvent,
    callback: (ik: CoreKernel<X>, payload?: A) => Promise<unknown>,
  ): () => void {
    const entry = (ik: CoreKernel<X>, payload?: A) => callback(ik, payload);
    this.eventMap.set(event, [...(this.eventMap.get(event) ?? []), entry]);
    return () => {
      this.eventMap.set(
        event,
        (this.eventMap.get(event) ?? []).filter((el) => el !== entry),
      );
    };
  }

  /**
   * Set core state code
   * @param message
   */
  setState(message: string): void {
    this.state = message;
  }

  /**
   * Get core state code
   */
  getState(): string {
    return this.state;
  }

  /**
   * Set global crypt client
   * @link ICoreCClient
   * @param crypto
   */
  setCryptoClient(crypto: X | null): void {
    this.cryptoClient = crypto;
  }

  /**
   * Get global crypt client
   * @link ICoreCClient
   */
  getCryptoClient(): X | null {
    return this.cryptoClient;
  }

  /**
   * Has global crypt client
   * @link ICoreCClient
   */
  hasCryptoClient(): boolean {
    return this.cryptoClient !== null;
  }

  /**
   * Get database object of the core kernel module
   * @link ICoreDb
   */
  getDb(): ICoreDb {
    return this.coreModule.getDb();
  }

  /**
   * Get the offline flag
   */
  getOffline(): boolean {
    return this.offline;
  }

  /**
   * Set the offline flag
   * @param mode
   */
  setOffline(mode: boolean): void {
    this.offline = mode;
  }

  /**
   * Get environment config store
   * @link EnvStore
   */
  getConfigStore(): IStore {
    return this.envStore;
  }

  /**
   * Get dev mode flag
   */
  getDevMode(): boolean {
    return this.devMode;
  }

  /**
   * Set dev mode flag
   */
  setDevMode(mode: boolean): void {
    this.devMode = mode;
  }

  /**
   * register new module
   * @see CoreKernelModule
   * @param module
   * @typeParam X Type of Crypto client.
   */
  addModule(...module: ICoreKernelModule<any, any, any, any, any>[]): void {
    this.moduleList.push(...module);
  }

  /**
   * @see CoreKernelExtension
   * @param name Name of the extension
   * @param ext Extension to add
   */
  addExtension(name: string, ext: CoreKernelExtension): void {
    this.extension.set(name, ext);
  }

  /**
   * @see CoreKernelExtension
   * @param name Name of the extension
   */
  getExtension<A extends CoreKernelExtension>(name: string): A {
    if (!this.extension.get(name)) {
      throw this.lError('Extension missing in CoreKernelExtension');
    }
    return this.extension.get(name) as A;
  }

  setBaseModule(module: Y): void {
    this.kernelModule = module;
  }

  setCoreModule<E extends ICoreModule>(module: E): void {
    this.coreModule = module;
  }

  async stop(): Promise<boolean> {
    const workload: Promise<void>[] = [];
    await this.triggerEvent('stop');
    await Promise.all(this.extension.map((e) => e.stop()));
    this.moduleList.forEach((el) => workload.push(el.shutdown()));
    await Promise.all(workload);
    await this.getModule().shutdown();
    await this.getCoreModule().shutdown();
    this.setState('exited');
    await this.globalLogger.flush();
    return true;
  }

  getChildModule<T extends ICoreAnyModule = ICoreAnyModule>(
    modName: string,
  ): T {
    const mod = this.moduleList.find((mo) => mo.getName() === modName);
    if (mod) {
      return mod as T;
    }
    throw this.lError(`Module ${modName} not found`);
  }

  getModCount(full = false): number {
    return this.moduleList.length + (full ? 2 : 0);
  }

  private preloadSetup() {
    const st = this.getConfigStore();
    this.appVersion = st.get(StoreGlobal.GLOBAL_APP_VERSION) ?? '';
    if (!this.folderCreateSkip) {
      try {
        XUtil.createFolderBulk(
          st.get(StoreGlobal.GLOBAL_PATH_HOME) || '',
          st.get(StoreGlobal.GLOBAL_PATH_DATA) || '',
          st.get(StoreGlobal.GLOBAL_PATH_DB) || '',
          st.get(StoreGlobal.GLOBAL_PATH_TEMP) || '',
        );
      } catch (e) {
        console.error(e);
        console.error(`Cant create config folder at $GLOBAL_PATH_HOME`);
        this.error(e);
        this.error(`Cant create config folder at $GLOBAL_PATH_HOME`);
        process.exit(1);
      }

      for (const folder of this.globalFolderKeys) {
        const fPath = st.get(folder)!;
        if (XUtil.createFolderIfNotExist(fPath)) {
          this.debug(`Global folder for ${folder} @${fPath} created`);
        }
      }
    }
  }

  /**
   * Prints the default startup message
   * @private
   */
  private startUpInfo() {
    const out = [
      `Starting Kernel`,
      `⊢ Code:           ${this.appCode}`,
      `⊢ Version:        ${this.envStore.get(StoreGlobal.GLOBAL_APP_VERSION)}`,
      `⊢ Mode:           ${this.devMode ? 'Dev' : 'Prod'}`,
      `⊢ Mod count:      ${this.moduleList.length}`,
      `⊢ Action count:   ${this.getActionList().length}`,
      `⊢ Service count:  ${this.getServiceList().length}`,
      `⊢ Log level:      ${this.globalLogger.getLogLevel()}`,
    ];
    out.forEach((x) => this.info(x));
  }
  /**
   * @private
   */

  private async startUp() {
    await this.getCoreModule().register('core-load');
    await this.getModule().register('load');
    await initHandler(this.moduleList, this);
    await this.getCoreModule().start();
    await this.getModule().start();
    await Promise.all(
      this.extension.map((e) => {
        if (e.start !== undefined) {
          return e.start();
        }
        return Promise.resolve();
      }),
    );
    await this.getCoreModule().final();
    await this.getModule().final();
    for (const mod of this.moduleList) {
      if (mod.final !== undefined) {
        await mod.final();
      }
    }
    await this.triggerEvent('start');
  }

  getActionList(full = false): ICoreAction[] {
    const out: ICoreAction[] = [];
    if (full) {
      this.coreModule.getActionList().forEach((el) => out.push(el));
      this.kernelModule?.getActionList().forEach((el) => out.push(el));
    }
    this.moduleList.forEach((el) => {
      out.push(...el.getActionList());
    });
    return out;
  }

  getServiceList(full = false): ICoreService[] {
    const out: ICoreService[] = [];
    if (full) {
      this.coreModule.getServiceList().forEach((el) => out.push(el));
      this.kernelModule?.getServiceList().forEach((el) => out.push(el));
    }
    this.moduleList.forEach((el) => {
      out.push(...el.getServiceList());
    });
    return out;
  }
}
