import { CoreDBCon, CoreKernelModule } from './classes';
import { InMemCache } from './modules';
import { BackgroundService } from './services';
import type { ICoreKernel, ICoreModule } from './lib';
import CoreDb from './database/CoreDb';

/**
 * CoreModule is the primary module that orchestrates the core services of the application.
 * It extends {@link CoreKernelModule} with specific type parameters and implements {@link ICoreModule}.
 * The module is responsible for initializing the core database, setting up an in-memory cache,
 * and registering essential background services.
 *
 * @extends CoreKernelModule<ICoreKernel<any>, CoreDb, null, InMemCache, null>
 * @implements ICoreModule
 */
export default class CoreModule
  extends CoreKernelModule<ICoreKernel<any>, CoreDb, null, InMemCache, null>
  implements ICoreModule
{
  cdb: CoreDBCon<any>;

  /**
   * @param kernel
   * @param dbFunc
   */
  constructor(
    kernel: ICoreKernel<any>,
    dbFunc: (mod: CoreModule) => CoreDBCon<any>,
  ) {
    super('core', kernel);
    this.addService(new BackgroundService(this));
    this.cdb = dbFunc(this);
  }

  async initModule(): Promise<void> {
    this.setCache(new InMemCache(this, 480000));

    this.cdb.setEntityCache(true);
    const db = new CoreDb(this.cdb);

    this.setDb(db);
  }
}
