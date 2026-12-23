/* eslint-disable max-classes-per-file */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  Column,
  type CoreDBCon,
  CoreEntity,
  type CoreEntityWrapper,
  CoreKernelModule,
  Entity,
} from '../../classes';
import type { ICoreKernel } from '../../lib';
import type { TransactionTestOptions } from './transaction';

@Entity('Product')
class Product extends CoreEntity {
  @Column({ dataType: 'string' })
  name: string;

  constructor(name = '') {
    super();
    this.name = name;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

/**
 * Tests for the queries of a SQL database. Every bundle runs the same ones.
 */
export default function testSQL(options: TransactionTestOptions) {
  const run = `sql_${process.pid}_${Date.now().toString(36)}`;

  describe('order, limit and offset', () => {
    let db: CoreDBCon<any, any>;
    let products: CoreEntityWrapper<Product>;

    beforeAll(async () => {
      db = options.create(new Mod(`${run}_order`, options.kernel), '0');
      products = db.registerEntity(new Product());
      await db.start();
      for (const name of ['b', 'c', 'a']) {
        await products.createObject(new Product(name));
      }
    });

    afterAll(async () => {
      await options.cleanUp?.(db);
      await db.disconnect();
    });

    const names = async (query: any) =>
      (await products.getObjList(query)).map((el) => el.name);

    test('valid values work', async () => {
      const order = [{ key: 'name', order: 'DESC' }];
      expect(await names({ order })).toEqual(['c', 'b', 'a']);
      expect(await names({ order, limit: 1 })).toEqual(['c']);
      expect(await names({ order, offset: 1 })).toEqual(['b', 'a']);
      expect(await names({ order, limit: 1, offset: 1 })).toEqual(['b']);
      expect(await names({ order, limit: 0 })).toEqual([]);
      // As they often come from a request
      expect(await names({ order, limit: '1', offset: '1' })).toEqual(['b']);
      expect(await names({ order: [{ key: 'name', order: 'asc' }] })).toEqual([
        'a',
        'b',
        'c',
      ]);
    });

    test.each([
      { order: [{ key: '(SELECT 1)', order: 'ASC' }] },
      { order: [{ key: 'name', order: 'ASC, (SELECT 1)' }] },
      { order: [{ key: 'missing', order: 'ASC' }] },
      { limit: '1 + 1' },
      { limit: 1.5 },
      { limit: Number.NaN },
      { limit: 1, offset: '(SELECT 1)' },
    ])('invalid values are refused: %j', async (query) => {
      await expect(names(query)).rejects.toThrow(/^(Unknown|Invalid)/);
    });
  });
}
