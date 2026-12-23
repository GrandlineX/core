import testCore from './core';
import testDb from './dbcon';
import testStart from './start';
import testOrm from './orm';
import testStore from './store';
import testEnd from './end';
import testUtils from './util';
import testType from './type';
import testService from './service';
import testLogger from './logger';
import testSQL from './sql';
import testQuery from './query';
import testCache from './cache';
import testQueue from './queue';
import testSchema from './schema';
import testTransaction from './transaction';

const TestLib = {
  testCore,
  testService,
  testDb,
  testStart,
  testOrm,
  testStore,
  testEnd,
  testUtils,
  testType,
  testLogger,
  testTransaction,
  testSQL,
  testQuery,
  testCache,
  testQueue,
  testSchema,
};

export default TestLib;
