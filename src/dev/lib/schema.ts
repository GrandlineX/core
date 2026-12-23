/* eslint-disable max-classes-per-file, no-use-before-define, @typescript-eslint/no-use-before-define, @typescript-eslint/no-useless-constructor */
import { describe, expect, test, vi } from 'vitest';
import {
  Check,
  Column,
  type CoreDBCon,
  CoreDBUpdate,
  CoreEntity,
  type CoreEntityWrapper,
  CoreKernelModule,
  Entity,
  Index,
  Unique,
} from '../../classes';
import type { ICoreKernel } from '../../lib';
import { InMemCache } from '../../modules';
import type { TransactionTestOptions } from './transaction';

const longName =
  'aFieldWithAVeryLongNameThatDoesNotFitIntoTheNameOfAConstraint';

/** Refers to a class that comes later, and that one refers back */
@Unique<TaskCard>(['board', 'num'])
@Index<TaskCard>(['board', 'createdAt'])
@Check('num > 0')
@Entity('TaskCard')
class TaskCard extends CoreEntity {
  @Column({
    dataType: 'uuid',
    references: () => TaskBoard,
    onDelete: 'cascade',
  })
  board: string;

  @Column({ dataType: 'int' })
  num: number;

  @Column({
    dataType: 'uuid',
    canBeNull: true,
    references: () => TaskCard,
    onDelete: 'set null',
    index: false,
  })
  parent: string | null;

  @Column({ dataType: 'date' })
  createdAt: Date;

  constructor(board = '', num = 1, parent: string | null = null) {
    super();
    this.board = board;
    this.num = num;
    this.parent = parent;
    this.createdAt = new Date('2024-07-01T12:00:00.000Z');
  }
}

@Entity('TaskBoard')
class TaskBoard extends CoreEntity {
  @Column({ dataType: 'string', unique: true })
  name: string;

  @Column({
    dataType: 'uuid',
    canBeNull: true,
    references: () => TaskCard,
    onDelete: 'set null',
  })
  first: string | null;

  @Column({ dataType: 'string', index: true })
  [longName]: string;

  constructor(name = '') {
    super();
    this.name = name;
    this.first = null;
    this[longName] = '';
  }
}

@Entity('TaskNote')
class TaskNote extends CoreEntity {
  @Column({ dataType: 'uuid', references: () => TaskBoard })
  board: string;

  constructor(board = '') {
    super();
    this.board = board;
  }
}

@Entity('AllValues')
class AllValues extends CoreEntity {
  @Column({ dataType: 'long' })
  long: number;

  @Column({
    dataType: 'double',
    canBeNull: true,
    dbType: { postgres: 'NUMERIC(10,2)', mariadb: 'DECIMAL(10,2)' },
  })
  price: number | null;

  @Column({ dataType: 'boolean', canBeNull: true })
  flag: boolean | null;

  @Column({ dataType: 'serial' })
  counter: number | null;

  @Column({ dataType: 'int', dbType: 'SMALLINT', default: 7 })
  small: number;

  @Column({ dataType: 'string', default: "it's" })
  text: string;

  @Column({ dataType: 'boolean', default: true })
  active: boolean;

  constructor(
    long = 0,
    price: number | null = null,
    flag: boolean | null = null,
  ) {
    super();
    this.long = long;
    this.price = price;
    this.flag = flag;
    this.counter = null;
    this.small = 1;
    this.text = '';
    this.active = false;
  }
}

/** The shop before the update */
@Entity('ShopOwner')
class OwnerOld extends CoreEntity {
  @Column({ dataType: 'string' })
  name: string;

  constructor(name = '') {
    super();
    this.name = name;
  }
}

@Check("amount <> 'x'")
@Entity('ShopItem')
class ItemOld extends CoreEntity {
  @Column({ dataType: 'uuid', references: () => OwnerOld, onDelete: 'cascade' })
  owner: string;

  @Column({ dataType: 'string' })
  title: string;

  @Column({ dataType: 'string', unique: true })
  code: string;

  @Column({ dataType: 'string', canBeNull: true })
  amount: string | null;

  @Column({ dataType: 'string', index: true })
  unused: string;

  constructor(owner = '', code = '', amount: string | null = null) {
    super();
    this.owner = owner;
    this.title = `title ${code}`;
    this.code = code;
    this.amount = amount;
    this.unused = 'x';
  }
}

@Entity('ShopTrash')
class Trash extends CoreEntity {
  constructor() {
    super();
  }
}

@Entity('VersionThree')
class Version3 extends CoreEntity {
  @Column({
    dataType: 'string',
    foreignKey: { key: 'e_id', relation: 'shop_owner' },
  })
  owner: string;

  @Column({ dataType: 'string', unique: true })
  code: string;

  @Column({ dataType: 'long', canBeNull: true })
  big: number | null;

  @Column({ dataType: 'date' })
  createdAt: Date;

  constructor() {
    super();
    this.owner = '';
    this.code = '';
    this.big = null;
    this.createdAt = new Date();
  }
}

/** And after it */
@Entity('ShopOwner')
class OwnerNew extends CoreEntity {
  @Column({ dataType: 'string', unique: true })
  name: string;

  @Column({ dataType: 'int', default: 3 })
  level: number;

  @Column({ dataType: 'serial' })
  num: number | null;

  constructor(name = '') {
    super();
    this.name = name;
    this.level = 1;
    this.num = null;
  }
}

@Unique<GoodsNew>(['owner', 'label'])
@Index<GoodsNew>(['label', 'amount'])
@Check('amount < 1000')
@Entity('ShopGoods')
class GoodsNew extends CoreEntity {
  @Column({ dataType: 'uuid', references: () => OwnerNew })
  owner: string;

  @Column({ dataType: 'string' })
  label: string;

  @Column({ dataType: 'string' })
  code: string;

  @Column({ dataType: 'int', default: 0 })
  amount: number;

  @Column({
    dataType: 'uuid',
    canBeNull: true,
    references: () => GoodsNew,
    onDelete: 'set null',
  })
  parent: string | null;

  @Column({ dataType: 'date' })
  created: Date;

  constructor(owner = '', label = '') {
    super();
    this.owner = owner;
    this.label = label;
    this.code = '';
    this.amount = 0;
    this.parent = null;
    this.created = new Date();
  }
}

@Entity('ShopReview')
class Review extends CoreEntity {
  @Column({ dataType: 'uuid', references: () => GoodsNew, onDelete: 'cascade' })
  goods: string;

  constructor(goods = '') {
    super();
    this.goods = goods;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

/**
 * Tests for the tables of a SQL database. Every bundle runs the same ones.
 */
export default function testSchema(options: TransactionTestOptions) {
  const run = `schema_${process.pid}_${Date.now()}`;

  const build = (
    name: string,
    entities: CoreEntity[],
    version = '0',
    cached = false,
  ): CoreDBCon<any, any> => {
    const module = new Mod(`${run}_${name}`, options.kernel);
    module.setCache(new InMemCache(module));
    const db = options.create(module, version);
    db.setEntityCache(cached);
    entities.forEach((el) => db.registerEntity(el));
    return db;
  };

  const withDb = async (
    db: CoreDBCon<any, any>,
    fn: () => Promise<void>,
    keep = false,
  ) => {
    await db.start();
    try {
      await fn();
    } finally {
      if (!keep) {
        await options.cleanUp?.(db);
      }
      await db.disconnect();
    }
  };

  const get = <E extends CoreEntity>(
    db: CoreDBCon<any, any>,
    name: string,
  ): CoreEntityWrapper<E> => db.getEntityWrapper<E>(name);

  describe('constraints', () => {
    const tasks = [new TaskNote(), new TaskCard(), new TaskBoard()];

    test('tables match their classes, names are fixed', async () => {
      const db = build('names', tasks);
      await withDb(db, async () => {
        expect(await db.getSchema().compare()).toEqual([]);
        const tables = await (db as any).schemaDriver.inspect([
          'task_card',
          'task_board',
          'missing',
        ]);
        expect([...tables.keys()].sort()).toEqual(['task_board', 'task_card']);
        const card = tables.get('task_card');
        const names = (list: { name: string }[]) =>
          list.map((el) => el.name.toLowerCase()).sort();
        expect(card.primaryKey).toEqual(['e_id']);
        expect(names(card.unique)).toEqual(['task_card_board_num_key']);
        expect(names(card.indexes)).toEqual([
          'task_card_board_createdat_idx',
          'task_card_board_idx',
        ]);
        expect(names(card.foreignKeys)).toEqual([
          'task_card_board_fkey',
          'task_card_parent_fkey',
        ]);
        expect(names(card.checks)).toHaveLength(1);
        const [long] = tables
          .get('task_board')
          .indexes.filter((el: any) => el.name.startsWith('task_board_a'));
        expect(long.name.length).toBe(63);
        expect(long.name).toMatch(/_[0-9a-f]{8}_idx$/);
      });
    });

    test('the database refuses invalid rows', async () => {
      const db = build('refuse', tasks);
      await withDb(db, async () => {
        const boards = get<TaskBoard>(db, 'TaskBoard');
        const cards = get<TaskCard>(db, 'TaskCard');
        const board = await boards.createObject(new TaskBoard('a'));
        await cards.createObject(new TaskCard(board.e_id, 1));
        await cards.createObject(new TaskCard(board.e_id, 2));
        await expect(
          cards.createObject(new TaskCard(board.e_id, 2)),
        ).rejects.toThrow();
        await expect(
          cards.createObject(new TaskCard(board.e_id, 0)),
        ).rejects.toThrow();
        await expect(
          cards.createObject(new TaskCard('missing', 1)),
        ).rejects.toThrow();
        await expect(boards.createObject(new TaskBoard('a'))).rejects.toThrow();
        expect(await cards.getObjList()).toHaveLength(2);
      });
    });

    test('delete rules apply to the rows and to the cache', async () => {
      const db = build('rules', tasks, '0', true);
      await withDb(db, async () => {
        const boards = get<TaskBoard>(db, 'TaskBoard');
        const cards = get<TaskCard>(db, 'TaskCard');
        const notes = get<TaskNote>(db, 'TaskNote');
        const board = await boards.createObject(new TaskBoard('a'));
        const parent = await cards.createObject(new TaskCard(board.e_id, 1));
        const child = await cards.createObject(
          new TaskCard(board.e_id, 2, parent.e_id),
        );
        // Also with upper case letters in the name of a field
        expect(Object.keys((await cards.getObjList())[0]!).sort()).toEqual(
          Object.keys(parent).sort(),
        );
        // In the cache from here on
        expect((await cards.getObjById(child.e_id))?.parent).toBe(parent.e_id);
        await cards.delete(parent.e_id);
        expect((await cards.getObjById(child.e_id))?.parent).toBeNull();

        const note = await notes.createObject(new TaskNote(board.e_id));
        await expect(boards.delete(board.e_id)).rejects.toThrow();
        expect(await cards.getObjById(child.e_id)).not.toBeNull();
        await notes.delete(note.e_id);
        await boards.delete(board.e_id);
        expect(await cards.getObjById(child.e_id)).toBeNull();
      });
    });
  });

  describe('values', () => {
    test('come back as they were written', async () => {
      const db = build('values', [new AllValues()]);
      await withDb(db, async () => {
        expect(await db.getSchema().compare()).toEqual([]);
        const values = get<AllValues>(db, 'AllValues');
        const big = Number.MAX_SAFE_INTEGER;
        const list = [
          await values.createObject(new AllValues(big, 12.5, true)),
          await values.createObject(new AllValues(-1, 0, false)),
          await values.createObject(new AllValues()),
        ];
        expect(list.map((el) => el.counter)).toEqual([1, 2, 3]);
        for (const el of list) {
          expect(await values.getObjById(el.e_id)).toEqual(el);
        }
        expect(await values.getObjList({ search: { flag: true } })).toEqual([
          list[0],
        ]);
        expect(await values.getObjList({ search: { flag: false } })).toEqual([
          list[1],
        ]);
      });
    });

    test('numbers are not used twice', async () => {
      const db = build('serial', [new AllValues()]);
      await withDb(db, async () => {
        const values = get<AllValues>(db, 'AllValues');
        const list = await Promise.all(
          Array.from({ length: 10 }, () =>
            values.createObject(new AllValues()),
          ),
        );
        expect(new Set(list.map((el) => el.counter)).size).toBe(10);
      });
    });

    test('defaults apply to SQL of your own', async () => {
      const db = build('defaults', [new AllValues()]);
      await withDb(db, async () => {
        const schema = db.getSchema();
        const table = schema.tableName('AllValues');
        const rows = await schema.sql`
          INSERT INTO ${table} (e_id, long, counter)
          VALUES (${'x'}, ${5}, ${1}) RETURNING e_id;`;
        expect(rows).toEqual([{ e_id: 'x' }]);
        expect(
          await get<AllValues>(db, 'AllValues').getObjById('x'),
        ).toMatchObject({ small: 7, text: "it's", active: true, long: 5 });
      });
    });

    test('a whole number that is not exact is an error', async () => {
      const db = build('big', [new AllValues()]);
      await withDb(db, async () => {
        const schema = db.getSchema();
        await schema.sql`
          INSERT INTO ${schema.tableName('AllValues')} (e_id, long, counter)
          VALUES (${'x'}, 9007199254740993, ${1});`;
        await expect(
          get<AllValues>(db, 'AllValues').getObjById('x'),
        ).rejects.toThrow('too large');
      });
    });
  });

  describe('updates', () => {
    const newShop = () => [new OwnerNew(), new GoodsNew(), new Review()];

    class ShopUpdate extends CoreDBUpdate<any> {
      private readonly times: number;

      constructor(db: any, times = 1) {
        super('0', '1', db);
        this.times = times;
      }

      async perform(): Promise<boolean> {
        for (let i = 0; i < this.times; i += 1) {
          await this.steps();
        }
        return true;
      }

      private async steps() {
        await this.addUnique('ShopOwner', 'name');
        await this.addColumn('ShopOwner', 'level');
        await this.addColumn('ShopOwner', 'num');
        await this.renameTable('ShopItem', 'ShopGoods');
        await this.renameColumn('ShopGoods', 'title', 'label');
        await this.dropUnique('ShopGoods', 'code');
        await this.dropChecks('ShopGoods');
        await this.alterColumn('ShopGoods', 'amount');
        await this.dropColumn('ShopGoods', 'unused');
        await this.addColumn('ShopGoods', 'parent');
        await this.addColumn('ShopGoods', 'created', {
          fill: new Date('2024-01-01T00:00:00.000Z'),
        });
        await this.addForeignKey('ShopGoods', 'owner');
        await this.addUnique('ShopGoods', ['owner', 'label']);
        await this.addIndex('ShopGoods', ['label', 'amount']);
        await this.addChecks('ShopGoods');
        await this.createTable('ShopReview');
        await this.dropTable('ShopTrash');
      }
    }

    const createOld = async (name: string) => {
      const old = build(name, [new OwnerOld(), new ItemOld(), new Trash()]);
      let owner = '';
      await withDb(
        old,
        async () => {
          owner = (
            await get<OwnerOld>(old, 'ShopOwner').createObject(
              new OwnerOld('o'),
            )
          ).e_id;
          await get<OwnerOld>(old, 'ShopOwner').createObject(new OwnerOld('p'));
          const items = get<ItemOld>(old, 'ShopItem');
          await items.createObject(new ItemOld(owner, 'a', '5'));
          await items.createObject(new ItemOld(owner, 'b'));
        },
        true,
      );
      return owner;
    };

    test.each([1, 2])('all changes, performed %i times', async (times) => {
      const name = `all_${times}`;
      const owner = await createOld(name);
      const db = build(name, newShop(), '1');
      db.setUpdateChain(new ShopUpdate(db, times));
      await withDb(db, async () => {
        expect(await db.getSchema().compare()).toEqual([]);
        const owners = get<OwnerNew>(db, 'ShopOwner');
        const goods = get<GoodsNew>(db, 'ShopGoods');
        const list = await goods.getObjList({
          order: [{ key: 'label', order: 'ASC' }],
        });
        expect(list.map((el) => [el.owner, el.label, el.amount])).toEqual([
          [owner, 'title a', 5],
          [owner, 'title b', 0],
        ]);
        expect(list[0]?.created).toEqual(new Date('2024-01-01T00:00:00.000Z'));
        const all = await owners.getObjList();
        expect(all.map((el) => el.level)).toEqual([3, 3]);
        expect(all.map((el) => el.num).sort()).toEqual([1, 2]);
        expect((await owners.createObject(new OwnerNew('q'))).num).toBe(3);

        // The rule is not "cascade" any more
        await expect(owners.delete(owner)).rejects.toThrow();
        await expect(
          goods.createObject(new GoodsNew(owner, 'title a')),
        ).rejects.toThrow();
        await expect(
          goods.createObject(new GoodsNew('missing', 'c')),
        ).rejects.toThrow();
        const tooMany = new GoodsNew(owner, 'c');
        tooMany.amount = 1000;
        await expect(goods.createObject(tooMany)).rejects.toThrow();
        await goods.createObject(new GoodsNew(owner, 'c'));
      });
    });

    test('an updated table is the same as a new one', async () => {
      await createOld('same');
      const updated = build('same', newShop(), '1');
      updated.setUpdateChain(new ShopUpdate(updated));
      const fresh = build('fresh', newShop(), '1');
      const read = async (db: CoreDBCon<any, any>) => {
        const tables: Map<string, any> = await (db as any).schemaDriver.inspect(
          ['shop_owner', 'shop_goods', 'shop_review'],
        );
        const byName = (a: { name: string }, b: { name: string }) =>
          a.name.localeCompare(b.name);
        return [...tables.values()].sort(byName).map((el) => ({
          ...el,
          columns: [...el.columns].sort(byName),
          unique: [...el.unique].sort(byName),
          indexes: [...el.indexes].sort(byName),
          foreignKeys: [...el.foreignKeys].sort(byName),
        }));
      };
      const withoutSchema = (value: unknown, db: CoreDBCon<any, any>) =>
        JSON.stringify(value).replaceAll(db.schemaName, '');
      await withDb(updated, async () => {
        const a = withoutSchema(await read(updated), updated);
        await withDb(fresh, async () => {
          expect(JSON.parse(a)).toEqual(
            JSON.parse(withoutSchema(await read(fresh), fresh)),
          );
        });
      });
    });

    test('a table can be created again under its old name', async () => {
      const db = build('again', [
        new OwnerOld(),
        new ItemOld(),
        new OwnerNew(),
        new GoodsNew(),
      ]);
      // Both classes named ShopOwner exist, the last one counts
      await withDb(db, async () => {
        await db.updateTransaction(async () => {
          const schema = db.getSchema();
          await schema.dropTable('ShopGoods');
          await schema.renameTable('ShopItem', 'ShopGoods');
          await schema.createTables('ShopItem');
          await expect(
            schema.renameTable('ShopItem', 'ShopGoods'),
          ).rejects.toThrow('exists already');
          await expect(schema.renameTable('Nope', 'Other')).rejects.toThrow(
            'not found',
          );
        });
      });
    });

    test('rows without a value stop the update, nothing is changed', async () => {
      await createOld('fill');
      class Bad extends CoreDBUpdate<any> {
        constructor(db: any) {
          super('0', '1', db);
        }

        async perform(): Promise<boolean> {
          await this.renameTable('ShopItem', 'ShopGoods');
          await this.addColumn('ShopGoods', 'created');
          return true;
        }
      }
      const bad = build('fill', newShop(), '1');
      bad.setUpdateChain(new Bad(bad));
      await expect(bad.start()).rejects.toThrow('Set "fill"');
      await bad.disconnect();

      const old = build('fill', [new OwnerOld(), new ItemOld(), new Trash()]);
      await withDb(old, async () => {
        expect(await old.getSchema().compare()).toEqual([]);
        expect(await get(old, 'ShopItem').getObjList()).toHaveLength(2);
      });
    });

    test('unknown fields need a description', async () => {
      await createOld('unknown');
      const db = build('unknown', [new OwnerOld(), new ItemOld(), new Trash()]);
      await withDb(db, async () => {
        const schema = db.getSchema();
        await expect(schema.addColumn('ShopTrash', 'extra')).rejects.toThrow(
          'no field extra',
        );
        await schema.addColumn('ShopTrash', 'extra', {
          column: { dataType: 'int', canBeNull: true },
        });
        await schema.addColumn('ShopTrash', 'extra', {
          column: { dataType: 'int', canBeNull: true },
        });
        await schema.dropColumn('ShopTrash', 'extra');
        await schema.dropColumn('ShopTrash', 'extra');
      });
    });
  });

  describe('comparison at the start', () => {
    test('reports differences and changes nothing', async () => {
      const first = build('compare', [new OwnerOld(), new ItemOld()]);
      await withDb(
        first,
        async () => {
          await first.updateTransaction(async () => {
            const schema = first.getSchema();
            await schema.dropIndex('ShopItem', 'owner');
            await schema.dropUnique('ShopItem', 'code');
            await schema.dropForeignKey('ShopItem', 'owner');
            await schema.addColumn('ShopItem', 'must', {
              column: { dataType: 'int' },
            });
            await schema.dropColumn('ShopOwner', 'name');
          });
        },
        true,
      );
      const db = build('compare', [new OwnerOld(), new ItemOld(), new Trash()]);
      const warn = vi.spyOn(db, 'warn').mockImplementation(() => {});
      await withDb(db, async () => {
        const messages = warn.mock.calls.map((el) =>
          String(el[0]).replace('Database differs from the entities, ', ''),
        );
        expect(messages.sort()).toEqual([
          'shop_item: column must is not part of the entity and needs a value, new objects fail',
          'shop_item: foreign key (owner) to shop_owner is missing or has another rule',
          'shop_item: index (owner) is missing',
          'shop_item: unique (code) is missing',
          'shop_owner: column name is missing',
          'shop_trash: the table is missing',
        ]);
        expect(await db.getSchema().compare()).toHaveLength(6);
      });
    });

    test('tables of version 3 have no differences', async () => {
      const db = build('three', [new Version3(), new OwnerOld()]);
      await withDb(db, async () => {
        const schema = db.getSchema();
        const table = schema.tableName('VersionThree');
        const owner = schema.tableName('ShopOwner');
        await schema.dropTable('VersionThree');
        await db.runScripts({
          exec: `CREATE TABLE ${table} (
            e_id TEXT NOT NULL PRIMARY KEY,
            owner TEXT REFERENCES ${db.schemaName === 'main' ? 'shop_owner' : owner}(e_id) NOT NULL,
            code TEXT NOT NULL UNIQUE,
            big BIGINT,
            createdAt TIMESTAMP NOT NULL
          );`,
          param: [],
        });
        expect(await schema.compare()).toEqual([]);
        // And they can be changed like new ones
        await schema.dropUnique('VersionThree', 'code');
        await schema.dropForeignKey('VersionThree', 'owner');
        expect(await schema.compare()).toHaveLength(2);
        await schema.addUnique('VersionThree', 'code');
        await schema.addForeignKey('VersionThree', 'owner');
        expect(await schema.compare()).toEqual([]);
      });
    });

    test('a new database has no differences', async () => {
      const db = build('quiet', [
        new TaskNote(),
        new TaskCard(),
        new TaskBoard(),
      ]);
      const warn = vi.spyOn(db, 'warn');
      await withDb(db, async () => {}, true);
      const again = build('quiet', [
        new TaskNote(),
        new TaskCard(),
        new TaskBoard(),
      ]);
      const warnAgain = vi.spyOn(again, 'warn');
      await withDb(again, async () => {});
      expect(warn).not.toHaveBeenCalled();
      expect(warnAgain).not.toHaveBeenCalled();
    });
  });
}
