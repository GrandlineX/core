import CoreService from './CoreService';
import type {
  ICoreCache,
  ICoreClient,
  ICoreKernel,
  ICoreKernelModule,
  ICorePresenter,
  IDataBase,
} from '../lib';
import { CoreTaskRunner, SKIPPED } from './CoreTaskRunner';

/**
 * A service that runs {@link loop} again and again, with a pause in between. The first
 * run starts right away. An error is logged, and the next run follows as usual.
 *
 * Runs never overlap, the pause begins at the end of a run. Call `stop()` within
 * {@link loop} to end the service.
 */
export default abstract class CoreLoopService<
  K extends ICoreKernel<any> = ICoreKernel<any>,
  T extends IDataBase<any, any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  E extends ICorePresenter<any> | null = any,
> extends CoreService<K, T, P, C, E> {
  interval: NodeJS.Timeout | null;

  timeOut: number;

  /** Longest time in milliseconds that {@link stop} waits for a running loop. */
  stopTimeout: number;

  private readonly runner = new CoreTaskRunner('skip');

  /**
   * @param name name of the service
   * @param timeout pause between two runs in milliseconds
   * @param module module the service belongs to
   * @param skipAutoStart do not start together with the module
   */
  constructor(
    name: string,
    timeout: number,
    module: ICoreKernelModule<K, T, P, C, E>,
    skipAutoStart?: boolean,
  ) {
    super(name, module, skipAutoStart);
    this.interval = null;
    this.timeOut = timeout;
    this.stopTimeout = 30_000;
    this.startUp = this.startUp.bind(this);
  }

  async start(): Promise<any> {
    if (this.state === 'INIT') {
      this.setRunning();
      this.schedule(0);
    } else if (!this.forceStop) {
      this.verbose(this.state);
      this.schedule(this.timeOut);
    }
  }

  async startUp(): Promise<any> {
    this.interval = null;
    if (this.forceStop) {
      this.setSleeping();
      return;
    }
    const result = await this.runner.run(async () => {
      this.setRunning();
      this.verbose(this.state);
      try {
        await this.loop();
      } catch (e) {
        this.error(e);
      }
    });
    if (result === SKIPPED) {
      // The run before a restart is not over yet, it plans the next one
      return;
    }
    this.setSleeping();
    if (!this.forceStop) {
      this.schedule(this.timeOut);
    }
  }

  /**
   * Plan the next run, after the usual pause. Not needed at the end of {@link loop}, it
   * happens by itself.
   */
  async next(): Promise<any> {
    if (!this.runner.isActive()) {
      await this.start();
    }
  }

  /** Waits for a running loop, but not longer than {@link stopTimeout} */
  async stop(): Promise<any> {
    this.debug('try to stop service');
    this.forceStop = true;
    this.clear();
    if (await this.runner.finish(this.stopTimeout)) {
      this.setSleeping();
      this.debug('Service Exit');
    } else {
      this.warn(`Still running after ${this.stopTimeout} ms, stop waiting`);
    }
  }

  isActive(): boolean {
    return (
      !this.forceStop && (this.interval !== null || this.runner.isActive())
    );
  }

  private schedule(time: number) {
    this.clear();
    this.interval = setTimeout(this.startUp, time);
  }

  private clear() {
    if (this.interval) {
      clearTimeout(this.interval);
      this.interval = null;
    }
  }

  setRunning() {
    if (!this.forceStop) {
      this.state = 'RUNNING';
    }
  }

  setSleeping() {
    this.state = 'SLEEPING';
  }

  /** The work of the service */
  abstract loop(): Promise<void>;
}
