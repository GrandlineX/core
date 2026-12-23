import { describe, expect, test } from 'vitest';
import {
  Check,
  Column,
  type ColumnProps,
  constraintName,
  CoreEntity,
  Entity,
  EntityValidator,
  getColumnMeta,
  getEntityConstraints,
  Index,
  InMemDB,
  literal,
  Unique,
  validateEntity,
} from '../src';
import { TestKernel } from '../src/dev';
import { CoreKernelModule } from '../src/classes';

@Entity('Target')
class Target extends CoreEntity {
  @Column({ dataType: 'serial' })
  num: number | null;

  constructor() {
    super();
    this.num = null;
  }
}

function withColumn(props: ColumnProps, ...decorators: ClassDecorator[]) {
  @Entity('Sample')
  class Sample extends CoreEntity {
    @Column(props)
    field: any;

    constructor() {
      super();
      this.field = null;
    }
  }
  [...decorators].reverse().forEach((el) => el(Sample));
  return new Sample();
}

const references = () => Target;

describe('classes', () => {
  test.each<[string, boolean, ColumnProps]>([
    ['references', true, { dataType: 'uuid', references }],
    ['cascade', true, { dataType: 'uuid', references, onDelete: 'cascade' }],
    ['no text', false, { dataType: 'int', references }],
    ['rule without target', false, { dataType: 'uuid', onDelete: 'cascade' }],
    [
      'set null without null',
      false,
      { dataType: 'uuid', references, onDelete: 'set null' },
    ],
    [
      'two targets',
      false,
      {
        dataType: 'uuid',
        references,
        foreignKey: { key: 'e_id', relation: 'target' },
      },
    ],
  ])('%s: %s', (_, valid, props) => {
    expect(validateEntity(withColumn(props))).toBe(valid);
  });

  test('fields of a constraint have to exist', () => {
    const props: ColumnProps = { dataType: 'int' };
    const sample = (el: ClassDecorator) => validateEntity(withColumn(props, el));
    expect(sample(Unique<any>(['e_id', 'field']))).toBe(true);
    expect(sample(Unique<any>(['e_id', 'missing']))).toBe(false);
    expect(sample(Index<any>(['missing']))).toBe(false);
    expect(sample(Index<any>([]))).toBe(false);
  });

  test('several constraints keep their order, a child class adds its own', () => {
    @Check('a > 0', 'mine')
    @Index<any>(['a'])
    @Index<any>(['b'])
    class Parent {}

    @Index<any>(['c'])
    class Child extends Parent {}

    expect(getEntityConstraints(new Parent() as any)).toEqual({
      unique: [],
      indexes: [['a'], ['b']],
      checks: [{ expression: 'a > 0', name: 'mine' }],
    });
    expect(getEntityConstraints(new Child() as any).indexes).toHaveLength(3);
    expect(getEntityConstraints(new Parent() as any).indexes).toHaveLength(2);
  });
});

test('names are fixed and fit into every database', () => {
  expect(constraintName('task_card', ['board', 'number'], 'key')).toBe(
    'task_card_board_number_key',
  );
  const long = 'x'.repeat(60);
  const a = constraintName('task', [long, 'a'], 'idx');
  expect(a).toHaveLength(63);
  expect(a).toBe(constraintName('task', [long, 'a'], 'idx'));
  expect(a).not.toBe(constraintName('task', [long, 'b'], 'idx'));
});

test('values as SQL', () => {
  expect(literal("it's")).toBe("'it''s'");
  expect(literal(1.5)).toBe('1.5');
  expect(literal(false)).toBe('FALSE');
  expect(literal(null)).toBe('NULL');
  expect(() => literal(Number.NaN)).toThrow('Invalid default');
  expect(() => literal({})).toThrow('not supported');
});

test('serial can be empty, the database sets it', async () => {
  const meta: any = new Map([
    ['num', getColumnMeta(new Target(), 'num' as never)],
  ]);
  expect(EntityValidator.validateObj(meta, { num: null }, false).valid).toBe(
    true,
  );
  expect(EntityValidator.validateObj(meta, { num: 'a' }, false).valid).toBe(
    false,
  );

  class Mod extends CoreKernelModule<any, any, any, any, any> {
    async initModule(): Promise<void> {
      this.debug('init');
    }
  }
  const kernel = new TestKernel('TestKernel', 'tkernel', __dirname);
  const db = new InMemDB(new Mod('serial', kernel));
  const targets = db.registerEntity(new Target());
  await db.start();
  expect((await targets.createObject(new Target())).num).toBe(1);
  expect((await targets.createObject(new Target())).num).toBe(2);
  expect(() => db.getSchema()).toThrow('no tables');
});
