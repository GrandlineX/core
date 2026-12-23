import { expect, test } from 'vitest';
import { CoreKernelModule, type ICoreKernel, InMemDB } from '../src';
import { TestKernel, TestLib } from '../src/dev';

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, any, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

const kernel = new TestKernel('TestKernel', 'tkernel', import.meta.dirname);
const options: Parameters<typeof TestLib.testQuery>[0] = {
  kernel,
  create: (mod) => new InMemDB(mod),
};
TestLib.testSQL(options);
TestLib.testQuery(options);
TestLib.testQueue(options);

test('InMemDB refuses SQL', async () => {
  const db = new InMemDB(new Mod('items', kernel));
  await expect(db.sql`SELECT 1`).rejects.toThrow('no tables');
  await expect(db.runScripts({ exec: 'SELECT 1;', param: [] })).rejects.toThrow(
    'does not support SQL',
  );
});
