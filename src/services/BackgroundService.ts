import CoreLoopService from '../classes/CoreLoopService';
import type { ICoreKernelModule } from '../lib';

/** Runs every two minutes. It has nothing to do yet. */
export default class BackgroundService extends CoreLoopService {
  constructor(module: ICoreKernelModule<any, any, any, any, any>) {
    super('background-service', 120000, module);
    this.loop = this.loop.bind(this);
  }

  async loop() {
    this.verbose('run');
  }
}
