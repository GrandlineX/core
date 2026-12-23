import type { IBaseDBUpdate } from '../lib';
import CoreDBCon from './CoreDBCon';
import CoreDBPrefab from './CoreDBPrefab';
import type { ColumnProps } from './annotation';
import type { ColumnOptions, SQLName } from './sql';

/**
 * Represents a migration step that updates the database schema or data from one
 * version to another.
 * The update logic is encapsulated in the {@link performe} method, which must
 * be implemented by subclasses.  Updates can be chained by setting a
 * successor via {@link setNext}.  The {@link update} method runs the current
 * step, persists the new version and then recursively triggers the next step.
 *
 * @template D - The database instance type. Must be either {@link CoreDBCon} or
 * {@link CoreDBPrefab}.
 * @implements {IBaseDBUpdate}
 */
export default abstract class CoreDBUpdate<
  D extends CoreDBCon<any, any> | CoreDBPrefab<any>,
> implements IBaseDBUpdate
{
  srcVersion: string;

  tarVersion: string;

  /**
   * Run this step in a transaction, so that its changes and the new version are saved
   * together or not at all. Turn it off for statements that do not allow it, such as
   * `CREATE INDEX CONCURRENTLY`.
   */
  protected useTransaction = true;

  private readonly db: D;

  private readonly parts = new Set<string>();

  private nextUpdate: CoreDBUpdate<D> | null;

  protected constructor(srcVersion: string, tarVersion: string, db: D) {
    this.srcVersion = srcVersion;
    this.tarVersion = tarVersion;
    this.db = db;
    this.nextUpdate = null;
  }

  async update(): Promise<boolean> {
    if (this.useTransaction) {
      await this.db.updateTransaction(() => this.step());
    } else {
      await this.step();
    }
    this.db.info(
      `Update DB from ${this.srcVersion} to ${this.tarVersion} successful`,
    );
    return this.updateNext();
  }

  private async step(): Promise<void> {
    if (!(await this.perform())) {
      throw this.db.lError(
        `Updating DB from ${this.srcVersion} to ${this.tarVersion} failed`,
      );
    }
    await this.db.setConfig('dbversion', this.tarVersion);
    for (const part of this.parts) {
      await this.db.removeConfig(part);
    }
  }

  /**
   * Run a part of the update that must not run twice, such as a change of values.
   *
   * Most databases undo a failed update as a whole. MariaDB cannot undo changes of
   * tables, there a failed update runs again from its beginning. The functions of this
   * class skip what is done already, and so do parts with a name.
   * @param name unique within this update
   */
  protected async once(name: string, fn: () => Promise<void>): Promise<void> {
    const key = `update:${this.srcVersion}:${this.tarVersion}:${name}`;
    this.parts.add(key);
    if (await this.db.configExist(key)) {
      return;
    }
    await this.db.transaction(async () => {
      await fn();
      await this.db.setConfig(key, 'done');
    });
  }

  abstract perform(): Promise<boolean>;

  /** Create the table of an entity, and those it refers to */
  protected async createTable(className: string): Promise<void> {
    await this.db.getSchema().createTables(className);
  }

  protected async renameTable(from: string, to: string): Promise<void> {
    await this.db.getSchema().renameTable(from, to);
  }

  protected async dropTable(className: string): Promise<void> {
    await this.db.getSchema().dropTable(className);
  }

  /** Add a column as the class describes it, with its constraints and index */
  protected async addColumn(
    className: string,
    field: string,
    options?: ColumnOptions,
  ): Promise<void> {
    await this.db.getSchema().addColumn(className, field, options);
  }

  protected async renameColumn(
    className: string,
    from: string,
    to: string,
  ): Promise<void> {
    await this.db.getSchema().renameColumn(className, from, to);
  }

  /** Change type, default and `NOT NULL` of a column to what the class describes */
  protected async alterColumn(
    className: string,
    field: string,
    options?: ColumnOptions,
  ): Promise<void> {
    await this.db.getSchema().alterColumn(className, field, options);
  }

  /** Delete a column together with all constraints and indexes that use it */
  protected async dropColumn(className: string, field: string): Promise<void> {
    await this.db.getSchema().dropColumn(className, field);
  }

  protected async addIndex(
    className: string,
    fields: string | string[],
  ): Promise<void> {
    await this.db.getSchema().addIndex(className, fields);
  }

  protected async dropIndex(
    className: string,
    fields: string | string[],
  ): Promise<void> {
    await this.db.getSchema().dropIndex(className, fields);
  }

  protected async addUnique(
    className: string,
    fields: string | string[],
  ): Promise<void> {
    await this.db.getSchema().addUnique(className, fields);
  }

  protected async dropUnique(
    className: string,
    fields: string | string[],
  ): Promise<void> {
    await this.db.getSchema().dropUnique(className, fields);
  }

  /** Add the foreign key of a column, or replace one with another target or rule */
  protected async addForeignKey(
    className: string,
    field: string,
    column?: ColumnProps,
  ): Promise<void> {
    await this.db.getSchema().addForeignKey(className, field, column);
  }

  protected async dropForeignKey(
    className: string,
    field: string,
  ): Promise<void> {
    await this.db.getSchema().dropForeignKey(className, field);
  }

  /** Add the conditions of `@Check` that the table does not have yet */
  protected async addChecks(className: string): Promise<void> {
    await this.db.getSchema().addChecks(className);
  }

  /** Remove the conditions that the class does not have any more */
  protected async dropChecks(className: string): Promise<void> {
    await this.db.getSchema().dropChecks(className);
  }

  /**
   * Convert all fields with the `dataType` `date` from local time to UTC, once after
   * the change from version 3 if the app did not run in UTC.
   * @param zone time zone the app ran in, such as `Europe/Berlin`
   * @param skip fields that are in UTC already, by class name
   */
  protected async convertDatesToUTC(
    zone: string,
    skip?: Record<string, string[]>,
  ): Promise<void> {
    await this.db.getSchema().convertDatesToUTC(zone, skip);
  }

  /** Name of a table for {@link sql} */
  protected table(className: string): SQLName {
    return this.db.getSchema().tableName(className);
  }

  /** Run SQL of your own and return its rows. Values become parameters. */
  protected async sql<E = any>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<E[]> {
    return this.db.getSchema().sql<E>(strings, ...values);
  }

  async updateNext(): Promise<boolean> {
    if (this.nextUpdate !== null) {
      return this.nextUpdate.update();
    }
    return true;
  }

  setNext(db: CoreDBUpdate<D>): void {
    this.nextUpdate = db;
  }

  find(version: string): CoreDBUpdate<D> | null {
    if (this.srcVersion === version) {
      return this;
    }
    if (this.nextUpdate !== null) {
      return this.nextUpdate.find(version);
    }
    return null;
  }

  getDb(): D {
    return this.db;
  }

  getSource(): string {
    return this.srcVersion;
  }
}
