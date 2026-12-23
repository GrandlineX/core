import CoreService from './CoreService';
import { CoreTaskRunner, type OverlapOptions, SKIPPED } from './CoreTaskRunner';
import type {
  ICoreCache,
  ICoreClient,
  ICoreKernel,
  ICoreKernelModule,
  ICorePresenter,
  IDataBase,
} from '../lib';

/**
 * A service that runs {@link onTrigger} for every event with the name
 * {@link triggerName}. Once it is stopped it ignores events until it is started again.
 */
export default abstract class CoreTriggerService<
  K extends ICoreKernel<any> = ICoreKernel<any>,
  T extends IDataBase<any, any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  E extends ICorePresenter<any> | null = any,
  D = any,
> extends CoreService<K, T, P, C, E> {
  triggerName: string;

  /** Longest time in milliseconds that {@link stop} waits for running events */
  stopTimeout: number;

  private readonly runner: CoreTaskRunner;

  /**
   * @param name name of the service
   * @param triggerName name of the event
   * @param module module the service belongs to
   * @param options what to do with an event while another one is still running. Do not
   * wait for your own event within `onTrigger` with `queue`.
   */
  constructor(
    name: string,
    triggerName: string,
    module: ICoreKernelModule<K, T, P, C, E>,
    { overlap, stopTimeout = 30_000 }: OverlapOptions = {},
  ) {
    super(name, module, true);
    this.triggerName = triggerName;
    this.stopTimeout = stopTimeout;
    this.runner = new CoreTaskRunner(overlap);
    this.getKernel().on(triggerName, async (_, payload) => {
      if (this.forceStop) {
        this.debug(`Stopped, ignore ${triggerName}`);
        return false;
      }
      const result = await this.runner.run(() => this.onTrigger(payload));
      if (result === SKIPPED) {
        this.debug(`Skip ${triggerName}, the last one is not finished`);
        return false;
      }
      return result;
    });
  }

  abstract onTrigger(payload?: D): Promise<boolean>;

  async start() {
    this.forceStop = false;
    return true;
  }

  /** Waits for running events, but not longer than {@link stopTimeout} */
  async stop() {
    this.forceStop = true;
    if (!(await this.runner.finish(this.stopTimeout))) {
      this.warn(`Still running after ${this.stopTimeout} ms, stop waiting`);
    }
    return true;
  }

  /** It listens from the beginning, also without a start */
  isActive(): boolean {
    return !this.forceStop;
  }
}
