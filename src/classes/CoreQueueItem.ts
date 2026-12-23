import { Column } from './annotation';
import CoreEntity from './CoreEntity';

export type QueueState = 'pending' | 'running' | 'done' | 'error';

/**
 * Base of the entities in a queue, see `CoreQueueService`. Add the fields that your
 * work needs.
 */
export default abstract class CoreQueueItem extends CoreEntity {
  @Column({ dataType: 'string', index: true })
  state: QueueState;

  /** Message of the last error */
  @Column({ dataType: 'text', canBeNull: true })
  error: string | null;

  @Column({ dataType: 'date' })
  created: Date;

  /** Position in the queue, the database sets it */
  @Column({ dataType: 'serial' })
  position: number | null;

  protected constructor() {
    super();
    this.state = 'pending';
    this.error = null;
    this.created = new Date();
    this.position = null;
  }
}
