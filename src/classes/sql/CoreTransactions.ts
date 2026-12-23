import { AsyncLocalStorage } from 'async_hooks';
import { CoreSemaphor } from '../CoreSemaphor';

/**
 * What a database has to provide for {@link CoreTransactions}.
 *
 * @template C - The connection a transaction runs on
 */
export interface TransactionDriver<C> {
  /** Get a connection and start a transaction on it */
  begin(): Promise<C>;

  /** Rejects if the changes were not saved */
  commit(connection: C): Promise<void>;

  rollback(connection: C): Promise<void>;

  /** Run a statement without parameters, used for savepoints */
  execute(connection: C, sql: string): Promise<void>;

  /**
   * Give the connection back
   * @param broken the connection is in an unknown state and must not be used again
   */
  end(connection: C, broken: boolean): Promise<void>;

  /** An error that cannot be passed on, because there is another one or the changes are saved already */
  onError(message: string, error: unknown): void;
}

interface Root<C> {
  connection: C;
  /** Only one statement at a time runs on a connection */
  statements: CoreSemaphor;
  after: (() => Promise<void>)[];
  done: boolean;
}

interface Scope<C> {
  root: Root<C>;
  parent?: Scope<C>;
  depth: number;
  open: boolean;
  /** Savepoints are a stack, so nested transactions run one after another */
  nested: CoreSemaphor;
}

async function locked<T>(lock: CoreSemaphor, fn: () => Promise<T>): Promise<T> {
  const release = await lock.request();
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * Keeps track of the transaction the current code belongs to. Everything that is
 * called from within a transaction finds it by itself, also after an `await`.
 *
 * All connections that share an instance share their transactions.
 *
 * @template C - The connection a transaction runs on
 */
export class CoreTransactions<C> {
  private readonly driver: TransactionDriver<C>;

  private readonly storage = new AsyncLocalStorage<Scope<C>>();

  constructor(driver: TransactionDriver<C>) {
    this.driver = driver;
  }

  /** True if the current code runs in a transaction that is still open */
  isActive(): boolean {
    return this.current() !== undefined;
  }

  /**
   * Run a function in a transaction. An error undoes all changes and is passed on.
   * Within another transaction only the changes of this function are undone.
   */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const parent = this.current();
    return parent ? this.runNested(parent, fn) : this.runRoot(fn);
  }

  /**
   * Run statements on the connection of the transaction, or outside of it if there
   * is none.
   */
  async statement<T>(
    inside: (connection: C) => Promise<T>,
    outside: () => Promise<T>,
  ): Promise<T> {
    const scope = this.current();
    return scope ? this.onConnection(scope.root, inside) : outside();
  }

  /**
   * Run a function as soon as the transaction is over, whether it was saved or not.
   * Without a transaction it runs right away.
   */
  async after(fn: () => Promise<void>): Promise<void> {
    const scope = this.current();
    if (scope) {
      scope.root.after.push(fn);
    } else {
      await fn();
    }
  }

  /**
   * Timers and calls without `await` can outlive their transaction. They continue in
   * the one around it, or in none.
   */
  private current(): Scope<C> | undefined {
    const scope = this.storage.getStore();
    let current = scope;
    for (let el = scope; el; el = el.parent) {
      if (!el.open) {
        current = el.parent;
      }
    }
    return current;
  }

  private async onConnection<T>(
    root: Root<C>,
    fn: (connection: C) => Promise<T>,
  ): Promise<T> {
    return locked(root.statements, async () => {
      if (root.done) {
        throw new Error('The transaction is already over');
      }
      return fn(root.connection);
    });
  }

  private async runRoot<T>(fn: () => Promise<T>): Promise<T> {
    const root: Root<C> = {
      connection: await this.driver.begin(),
      statements: new CoreSemaphor(),
      after: [],
      done: false,
    };
    const scope = CoreTransactions.scope(root);
    let broken = false;
    try {
      const result = await this.inScope(scope, fn);
      await this.finish(root, () => this.driver.commit(root.connection));
      return result;
    } catch (error) {
      try {
        await this.finish(root, () => this.driver.rollback(root.connection));
      } catch (e) {
        broken = true;
        this.driver.onError('Rollback failed', e);
      }
      throw error;
    } finally {
      await this.driver.end(root.connection, broken);
      for (const after of root.after) {
        try {
          await after();
        } catch (e) {
          this.driver.onError('Failed after the end of a transaction', e);
        }
      }
    }
  }

  private async runNested<T>(
    parent: Scope<C>,
    fn: () => Promise<T>,
  ): Promise<T> {
    return locked(parent.nested, async () => {
      const { root } = parent;
      const scope = CoreTransactions.scope(root, parent);
      const name = `glx_${scope.depth}`;
      const execute = (sql: string) =>
        this.onConnection(root, (el) => this.driver.execute(el, sql));

      await execute(`SAVEPOINT ${name}`);
      try {
        const result = await this.inScope(scope, fn);
        await execute(`RELEASE SAVEPOINT ${name}`);
        return result;
      } catch (error) {
        try {
          await execute(`ROLLBACK TO SAVEPOINT ${name}`);
          await execute(`RELEASE SAVEPOINT ${name}`);
        } catch (e) {
          this.driver.onError('Rollback failed', e);
        }
        throw error;
      }
    });
  }

  private async inScope<T>(scope: Scope<C>, fn: () => Promise<T>): Promise<T> {
    const current = scope;
    try {
      return await this.storage.run(current, async () => fn());
    } finally {
      current.open = false;
    }
  }

  /** Statements that are already waiting still belong to the transaction */
  private async finish(root: Root<C>, fn: () => Promise<void>): Promise<void> {
    const current = root;
    await locked(current.statements, async () => {
      current.done = true;
      await fn();
    });
  }

  private static scope<C>(root: Root<C>, parent?: Scope<C>): Scope<C> {
    return {
      root,
      parent,
      depth: parent ? parent.depth + 1 : 0,
      open: true,
      nested: new CoreSemaphor(),
    };
  }
}
