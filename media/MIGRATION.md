# Migration

Update one major version at a time. Major and minor of every GrandLineX package
must match the version of `core`, so update all of them together.

## From 3.0 to 4.0

### One schema for all modules

In version 3 every module had a schema of its own, in SQLite a file. Now all modules of
an app share one, and the names of their tables start with the name of the module:

| Database   | Version 3          | Version 4                              |
| ---------- | ------------------ | -------------------------------------- |
| PostgreSQL | `task.card`        | `shop.task_card`                       |
| SQLite     | `card` in `task.db` | `task_card` in `shop.db`              |

`shop` is the `appCode` in lower case. Characters that are not allowed in SQL become
`_`. Set `DB_SCHEMA` for another name. The option `prefix` of the connection changes the
start of the table names of a module.

With tables from version 3 the start fails with an explanation. Nothing is moved on its
own. To move them:

1. **Prepare.** Change SQL of your own that names a table, also in old updates, because
   the move runs before them:

   ```ts
   // Before
   await db.runScripts({
     exec: `DELETE FROM ${db.schemaName}.card WHERE num < 1`,
     param: [],
   });

   // After
   await db.sql`DELETE FROM ${db.getEntityWrapper('Card')} WHERE num < ${1}`;
   ```

2. **Back up** the database, and stop all processes of the app. Version 3 does not find
   the tables any more after the move. The way back is the backup.
3. **Move.** Start the app once with `DB_MOVE_TO_PREFIX=true`. Every module moves its
   tables in one transaction. If one fails, the start ends, and the next one continues
   with the modules that are missing.
4. **Check** the log. It names every table with its old and new name.
5. **Remove** the setting.

Tables, views, triggers and types without an entity move as well. The `schema` of a
`foreignKey` is still the name of the other module. See the `MIGRATION.md` of your
bundle for details of the database.

### Events keep all functions

`on()` adds a function, before it replaced the one that was already there. All
functions of an event run one after another. `triggerEvent` returns the result of
the last one. If one fails, the others still run, then the error is thrown.

If you replaced a function on purpose, remove the old one first:

```ts
const off = kernel.on('report', async () => sendMail());

off();
kernel.on('report', async () => sendMessage());
```

### Updates check the values

`updateObject` and `updateObjectBulk` now throw an error if a value does not match
its column, as `createObject` already did. Before, the invalid value was written.

```ts
// Error: validation failed for Note update, Invalid Fields: rank
await notes.updateObject(id, { rank: 'high' as any });
```

### Missing database updates stop the start

The start fails if the version of the database is older than the version in your
code and no update leads there. Before, the database kept its old version and
nothing pointed to it. If the start fails after the update, add the missing
`CoreDBUpdate` to `setUpdateChain`.

### Modules must not depend on each other

If module `a` needs `b` and `b` needs `a`, the start fails and names the modules.
Before, it waited forever. Remove one of the two dependencies.

### Database updates run in a transaction

With `bundle-postgresql` and `bundle-sqlight`, every `CoreDBUpdate` runs in a
transaction together with its new version. After an error the database is as it was
before that update. The same applies to a new database: tables, `initNewDB` and
`initPrefabDB` are saved together or not at all.

Most updates need no change. Check yours for these cases:

- **`getRawDBObject()`** does not take part in the transaction. In PostgreSQL its
  queries wait for the locks of the transaction, and the update hangs. Use
  `runScripts` or `queryScript`.
- **`BEGIN` and `COMMIT` of your own** end the transaction early. Remove them.
- **Caught errors:** in PostgreSQL a failed query makes the whole transaction
  invalid, even if you catch the error. Put such a query into a transaction of its
  own, then only that one is undone:

```ts
try {
  await db.transaction(() =>
    db.runScripts({ exec: 'DROP TABLE shop.old', param: [] }),
  );
} catch (e) {
  db.warn('Table is already gone', e);
}
```

- **Statements that do not allow a transaction**, such as
  `CREATE INDEX CONCURRENTLY` or `VACUUM` in PostgreSQL. `PRAGMA foreign_keys` in
  SQLite has no effect in one and reports no error. Turn the transaction off for
  that update:

```ts
class AddIndex extends CoreDBUpdate<ShopDb> {
  protected useTransaction = false;
}
```

### Tables are compared at the start

If a table differs from its entity, the log shows a warning at every start, for
example `shop_item: index (owner) is missing`. Nothing is changed. Tables from
version 3 cause no warnings if they match your classes.

To fix a difference, write a `CoreDBUpdate`. It has functions for all changes, so you
need no SQL of your own:

```ts
class AddOwner extends CoreDBUpdate<ShopDb> {
  constructor(db: ShopDb) {
    super('1', '2', db);
  }

  async perform(): Promise<boolean> {
    await this.addColumn('Item', 'owner', { fill: defaultOwner });
    await this.addUnique('Item', ['owner', 'name']);
    await this.sql`DELETE FROM ${this.table('Item')} WHERE amount < ${1}`;
    return true;
  }
}
```

Type, default and constraints come from the class. Every function first checks if its
work is already done.

### Caches

- Objects from a cache are copies. If you changed one to change the cache, store it with
  `set` instead.
- `InMemCache` no longer has `keyMap` and `eMap`. Use `get`, `set` and `clearAll`.
- Classes that extend `CoreCache` have to accept any value in `set` and apply the
  lifetime in `options`. `encodeCacheValue` and `decodeCacheValue` turn values into text
  and back, `CoreCache.getTtl(options)` returns the lifetime in milliseconds. Call
  `forgetLoads(key)` when a value changes. `TestLib.testCache` checks your class.
- `get` returns `any` instead of `string`. Pass the type if you want it checked:
  `cache.get<string>('key')`.

### Services

A `CoreLoopService` plans its next run by itself. You can remove `await this.next()` at the
end of `loop()`, and a `try` that was only there to reach it. If your service should end
after a run, stop it:

```ts
// Before: no call of next()
async loop() {
  await this.work();
}

// After
async loop() {
  await this.work();
  await this.stop();
}
```

The pause begins at the end of `loop()`, no matter where `next()` is called.

A `CoreTriggerService` ignores its event after `stop()`, until it is started again.
`stopService` now also stops services that it left out before: loops that wait for their
next run, and services that were started with their module.

### `InMemDB` behaves like the other databases

`runScripts` and `queryScript` throw an error instead of returning an empty list. Use the
entities, `query()`, or a real database for tests with SQL of your own.

A search ignores the case of a text, does not find `null` with `not` and `notIn`, and
throws an error for unknown fields.

### No wildcards in `like`, `startsWith` and `endsWith`

`%` and `_` in the text stand for themselves. Before, they stood for any characters in SQL
databases, so `startsWith` with `user_1/` also found `userX1/`. For a pattern of your own, use
SQL: ``db.sql`SELECT * FROM ${users} WHERE name LIKE ${pattern}` ``.

### `null` in the list of `notIn`

It is ignored. Before, SQL databases found nothing at all with such a list. As before,
objects without a value are not found. To include them, use
`$or: [{ board: null }, { board: { mode: 'notIn', value: list } }]`.

### Lists check their order

`getObjList` throws an error if `order` names a field that the entity does not have,
or if `limit` or `offset` is not a whole number. SQL expressions as a sort key no
longer work. Use `queryScript` for them, and never pass values from a request into
its SQL.

### Database connections of your own

Classes based on `CoreDBCon` still work, but their `transaction()` only runs the
function and undoes nothing. For a SQL database, extend `CoreSQLCon` instead. It needs a
`dialect` and a `schemaDriver`. Its constructor takes the module and options
instead of a schema. Call `prepareTables()` at the end of `connect()` and
`unregister()` in `disconnect()`. If you
implement `IDataBase` without `CoreDBCon`, add `transaction`.

## From 2.0 to 3.0

### Named imports only

The package has no default export any more.

```ts
// Before
import CoreKernel from '@grandlinex/core';

// After
import { CoreKernel } from '@grandlinex/core';
```

### `execScripts` is now `runScripts`

`runScripts` takes the queries one by one instead of as a list. To read rows, use
the new `queryScript`.

```ts
// Before
await db.execScripts([{ exec: 'DELETE FROM main.note', param: [] }]);

// After
await db.runScripts({ exec: 'DELETE FROM main.note', param: [] });

const { rows } = await db.queryScript<{ title: string }>({
  exec: 'SELECT title FROM main.note',
  param: [],
});
```

If you wrote a database connection of your own, implement both methods.

### Type parameters of the database classes

`CoreDBCon` and `IDataBase` have an additional type parameter in third place, the
type of `meta` in the result of `queryScript`. It only matters if you pass more
than two type parameters.

```ts
// Before
class MyCon extends CoreDBCon<Raw, Result, K, T, P, C, X> {}

// After
class MyCon extends CoreDBCon<Raw, Result, null, K, T, P, C, X> {}
```

### Tests use vitest

The test helpers moved to `@grandlinex/core/dev`, need `vitest` 4.1.10 or newer
and no longer work with jest. `JestLib` is now `TestLib`, and its functions start
with `test` instead of `jest`.

```ts
// Before
import {
  JestLib,
  setupDevKernel,
  TestContext,
  TestKernel,
} from '@grandlinex/core';

JestLib.jestStart();

// After
import {
  setupDevKernel,
  TestContext,
  TestKernel,
  TestLib,
} from '@grandlinex/core/dev';

TestLib.testStart();
```

### Changed return value of `XUtil`

`XUtil.createFolderIfNotExist` returns `false` if the folder already existed.
Before, it always returned `true`. `XUtil.createFolderBulk` returns `false` as soon
as one of the folders existed. Do not use these values to detect errors.

## From 1.3 to 2.0

### New default data folder

Without `pathOverride`, the data folder is now `data/config/<appName>` in the
working directory. Before, it was `<appName>` in the home directory, on macOS in
`~/Library`. The app starts with empty folders if you change nothing.

Move the old folder, or keep the old place:

```ts
import { homedir } from 'node:os';

super({ appName: 'Worker', appCode: 'worker', pathOverride: homedir() });
```

On macOS use `path.join(homedir(), 'Library')`.

### Missing modules and entities throw an error

`getChildModule(name)` throws an error if the module does not exist, and
`getEntityWrapper(name)` does the same for an entity. Before, they returned `null`
and `undefined`. Remove checks for these values, or catch the error.

### Trigger services

A `CoreTriggerService` implements `onTrigger(payload)` instead of `start()`. The
constructor has no fourth argument `skipAutoStart` any more.

```ts
// Before
class ReportService extends CoreTriggerService {
  async start() {
    return true;
  }
}

// After
class ReportService extends CoreTriggerService {
  async onTrigger(payload?: unknown) {
    return true;
  }
}
```

### Creating entities

`createObject` takes an entity instead of a plain object with its properties.

```ts
// Before
await notes.createObject({ e_id: id, title: 'Milk' });

// After
await notes.createObject(new Note({ title: 'Milk' }));
```

### Database connections of your own

Classes that extend `CoreDBCon` must implement `countEntity(config, search)`.

### Smaller changes

- `EntityValidator.validateObj` and `validateObjKey` have no `entity` argument any
  more. `validateObjKey` returns `true` or `false` instead of an object.
- `TestKernel(appName, appCode, envFilePath, logger)` has no `testPath` any more.
- `TestContext.getEntity` takes `cleanUp: true` instead of `cleanUpPath`, and
  `modLength` instead of `modLenth`.
- `XUtil.setupEnvironment` was removed.
