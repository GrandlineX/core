import type {
  ICoreCache,
  ICoreClient,
  ICoreKernel,
  ICoreKernelModule,
  ICorePresenter,
  IDataBase,
  QInterface,
  QInterfaceSearch,
} from '../lib';
import type { EUpDateProperties } from './annotation';
import type CoreEntityWrapper from './CoreEntityWrapper';
import type CoreQueueItem from './CoreQueueItem';
import CoreService from './CoreService';
import { CoreTaskRunner } from './CoreTaskRunner';

export interface QueueOptions {
  /** Number of items that are read at once, 10 by default */
  batchSize?: number;

  /** Delete finished items instead of keeping them with the state `done` */
  deleteDone?: boolean;

  /**
   * Time in milliseconds after which the queue looks for items on its own, one minute by
   * default. It finds those that were not created with `add`, and tries again after an
   * error of the database.
   */
  pollTime?: number;

  /** Longest time in milliseconds that `stop()` waits for the current item, 30 seconds by default */
  stopTimeout?: number;
}

/**
 * Works through a table of the database, one item after another, in the order they were
 * added. An error in {@link handle} is saved in the item, and the next one follows.
 *
 * Items that were running when the app ended start again from the beginning, so
 * {@link handle} may see an item twice. Only one process may work on a queue.
 *
 * ```ts
 * @Entity('MailJob')
 * class MailJob extends CoreQueueItem {
 *   @Column({ dataType: 'string' })
 *   address: string;
 *
 *   constructor(address = '') {
 *     super();
 *     this.address = address;
 *   }
 * }
 *
 * class MailQueue extends CoreQueueService<MailJob> {
 *   constructor(module: MailModule) {
 *     super('mail-queue', module.getDb().mailJob, module);
 *   }
 *
 *   async handle(item: MailJob) {
 *     await send(item.address);
 *   }
 * }
 *
 * await mailQueue.add(new MailJob('someone@example.com'));
 * ```
 *
 * @template Q - Entity of the items
 */
export default abstract class CoreQueueService<
  Q extends CoreQueueItem,
  K extends ICoreKernel<any> = ICoreKernel<any>,
  T extends IDataBase<any, any> | null = any,
  P extends ICoreClient | null = any,
  C extends ICoreCache | null = any,
  E extends ICorePresenter<any> | null = any,
> extends CoreService<K, T, P, C, E> {
  readonly queue: CoreEntityWrapper<Q>;

  private readonly options: Required<QueueOptions>;

  private readonly runner = new CoreTaskRunner('skip');

  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Something was added since the last look into the table */
  private isDirty = false;

  /**
   * @param name name of the service
   * @param queue wrapper of the entity
   * @param module module the service belongs to
   */
  protected constructor(
    name: string,
    queue: CoreEntityWrapper<Q>,
    module: ICoreKernelModule<K, T, P, C, E>,
    options: QueueOptions = {},
  ) {
    super(name, module);
    this.queue = queue;
    this.options = {
      batchSize: 10,
      deleteDone: false,
      pollTime: 60_000,
      stopTimeout: 30_000,
      ...options,
    };
    if (!(this.options.batchSize >= 1) || !(this.options.pollTime > 0)) {
      throw this.lError('batchSize and pollTime have to be greater than 0');
    }
  }

  /**
   * Do the work of an item. An error sets its state to `error`. If the state is changed
   * here, for example back to `pending`, it stays that way.
   */
  abstract handle(item: Q): Promise<void>;

  /** Add an item. In a transaction the work starts after its end. */
  async add(item: Q): Promise<Q> {
    const result = await this.queue.createObject(item);
    await this.wake();
    return result;
  }

  /** Look for items now, for example after some were added without {@link add} */
  async wake(): Promise<void> {
    await this.queue.afterTransaction(async () => {
      this.isDirty = true;
      this.runInBackground();
    });
  }

  async start(): Promise<void> {
    this.forceStop = false;
    this.state = 'RUNNING';
    await this.wake();
  }

  /** Waits for the current item, but not longer than `stopTimeout` */
  async stop(): Promise<void> {
    this.forceStop = true;
    this.clearTimer();
    const { stopTimeout } = this.options;
    if (!(await this.runner.finish(stopTimeout))) {
      this.warn(`Still running after ${stopTimeout} ms, stop waiting`);
    }
    this.state = 'SLEEPING';
  }

  /** Runs in the background, an error is logged */
  private runInBackground(): void {
    if (this.forceStop || this.state !== 'RUNNING' || this.runner.isActive()) {
      // A running one looks again before it ends
      return;
    }
    this.clearTimer();
    this.runner
      .run(async () => {
        // Nobody works on them, or this function would not run
        await this.queue.updateWhere(
          { state: 'running' } as QInterfaceSearch<Q>,
          { state: 'pending' } as unknown as EUpDateProperties<Q>,
        );
        while (this.isDirty && !this.forceStop) {
          this.isDirty = false;
          await this.workOff();
        }
        return true;
      })
      .catch((e) => {
        this.error(e);
        return false;
      })
      .then((isDone) => {
        if (this.forceStop) {
          return;
        }
        if (isDone && this.isDirty) {
          this.runInBackground();
          return;
        }
        this.timer = setTimeout(() => {
          this.isDirty = true;
          this.runInBackground();
        }, this.options.pollTime);
      });
  }

  private async workOff(): Promise<void> {
    const query = {
      search: { state: 'pending' },
      order: [{ key: 'position', order: 'ASC' }],
      limit: this.options.batchSize,
    } as QInterface<Q>;
    let items = await this.queue.getObjList(query);
    while (items.length > 0) {
      for (const item of items) {
        if (this.forceStop) {
          return;
        }
        await this.workOn(item);
      }
      items = this.forceStop ? [] : await this.queue.getObjList(query);
    }
  }

  private async workOn(item: Q): Promise<void> {
    const current = item;
    // Not if it was deleted or changed since it was read
    if (!(await this.setState(item, 'pending', 'running', null))) {
      return;
    }
    current.state = 'running';
    current.error = null;
    try {
      await this.handle(current);
    } catch (e) {
      this.error(`Item ${item.e_id} failed`, e);
      const message = e instanceof Error ? e.message : String(e);
      await this.setState(item, 'running', 'error', message);
      return;
    }
    if (this.options.deleteDone) {
      await this.queue.deleteWhere({
        e_id: item.e_id,
        state: 'running',
      } as QInterfaceSearch<Q>);
    } else {
      await this.setState(item, 'running', 'done', null);
    }
  }

  private async setState(
    item: Q,
    from: Q['state'],
    state: Q['state'],
    error: string | null,
  ): Promise<boolean> {
    const count = await this.queue.updateWhere(
      { e_id: item.e_id, state: from } as QInterfaceSearch<Q>,
      { state, error } as unknown as EUpDateProperties<Q>,
    );
    return count > 0;
  }

  private clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
