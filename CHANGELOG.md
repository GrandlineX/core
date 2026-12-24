# Changelog
All notable changes to this project will be documented in this file.

## [Unreleased]
### Changed
- Breaking: `%` and `_` in the text of `like`, `startsWith` and `endsWith` are no wildcards any more. SQL databases now find the same as `InMemDB`, see [MIGRATION.md](MIGRATION.md)
- The npm package no longer contains `MIGRATION.md`, it is in the repository

## [4.0.0-alpha.1] - Unreleased
Contains breaking changes, see [MIGRATION.md](MIGRATION.md).
### Added
- `on()` returns a function that removes the callback again
- `CoreQueueService` and `CoreQueueItem`: a queue in the database. It works through the items one after another, saves errors and goes on after a restart
- `CoreTriggerService` accepts `{ overlap: 'allow' | 'skip' | 'queue' }` for events that arrive while the last one is still running, and `stopTimeout`
- `CoreTaskRunner`, the same for services of your own, and `isActive()` for services
- `flush()` in `CoreLogger`: the kernel calls it at the end of `stop()`, so that loggers can write what is still waiting
- `afterTransaction` of an entity runs a function after the current transaction
- `TestLib.testQueue`: tests for the queue with a database
- `CoreLoopService.stopTimeout`: longest time that `stop()` waits for a running loop, 30 seconds by default
- `registerEntity` of a `CoreDBPrefab` accepts `noCache`, like the one of the connection
- `transaction()` on database connections: all calls within belong to it, also those of the entities. An error undoes everything
- `CoreSQLCon`, a base class for SQL databases that only needs a connection and a `SQLDialect`
- `CoreTransactions`, the transactions of `CoreSQLCon` for connections of your own
- `TestLib.testTransaction`: tests for the transactions of a database connection
- `@Unique`, `@Index` and `@Check` for constraints and indexes of an entity
- `@Column` accepts `references`, `onDelete`, `default`, `index` and `dbType`, a type of the database such as `SMALLINT`
- `CoreDBUpdate` has functions to create, change and delete tables, columns, indexes and constraints, and `sql` for queries of your own. They work with every SQL database
- Caches keep any value, not only text: `Date`, `Buffer` and `bigint` keep their type. `set` accepts a lifetime, `{ ttl: 60 }` in seconds
- `getOrSet` of a cache loads a missing value, only once with several calls at the same time
- `scope(name)` of a cache: a part with keys of its own that can be cleared separately
- `registerEntity(entity, { cache })` turns the entity cache on or off for one entity, or sets its lifetime
- `encodeCacheValue` and `decodeCacheValue` for caches of your own
- `TestLib.testCache`: tests for a cache
- `once(name, fn)` in `CoreDBUpdate`: a part that does not run twice if an update is repeated. Only needed for databases that cannot undo changes of tables, such as MariaDB
- `SQLDialect` covers databases like MariaDB: quoted names, own types for keys, table options, `INSERT` that changes the existing row, no `UPDATE … RETURNING` and changes of tables that end a transaction
- Settings `DB_SCHEMA`, the name of the schema, and `DB_MOVE_TO_PREFIX`, which moves tables of version 3
- Entities can refer to entities of other modules
- `query()` of an entity: joins, also with entities of other modules, conditions, groups, `distinct`, pages and a choice of fields, checked by TypeScript
- `select()` of an entity: its values can be used with `in` and `notIn` of another search
- `$or`, `greaterOrEqual` and `smallerOrEqual` in a search
- `createBulk`, `updateWhere`, `deleteWhere` and `increment` for entities
- `populate` and `populateMany` of an entity wrapper
- `db.sql` runs SQL of your own: values become parameters, entity wrappers the name of their table
- `convertDatesToUTC(zone)` in `CoreDBUpdate`: converts dates that version 3 wrote in local time
- SQL databases compare their tables with the entities at the start and log a warning for every difference. Nothing is changed
- Deleting an object also clears the cache of entities that the database changes with it
- `TestLib.testSQL`, `TestLib.testQuery` and `TestLib.testSchema`: tests for the queries and tables of a SQL database
### Changed
- Start of version 4, all GrandLineX packages use the same major and minor version
- Breaking: an event can have several functions, a second `on()` no longer replaces the first one
- Breaking: `updateObject` and `updateObjectBulk` reject invalid values
- Breaking: the start fails if an update step of the database is missing
- Breaking: the start fails if modules depend on each other in a circle, before it waited forever
- `stopService` waits until the service has stopped
- Breaking: a `CoreLoopService` goes on without `next()`, only `stop()` ends it. A call of `next()` within `loop()` does nothing, so runs never overlap
- Breaking: a stopped `CoreTriggerService` ignores events until it is started again. `stop()` waits for running ones
- Services that were started with their module are `RUNNING`, before they stayed at `INIT`
- Breaking: an update of the database runs in a transaction together with its new version. `useTransaction = false` turns it off
- Breaking: a new database is created in one transaction, with all tables, `initNewDB` and `initPrefabDB`
- Breaking: `IDataBase` has the function `transaction`
- Breaking: all modules of an app share one schema, the names of their tables start with the name of the module: `shop.task_card` instead of `task.card`. The start fails if there are tables of version 3, see MIGRATION.md
- Breaking: `CoreSQLCon` creates the tables, sorted by their foreign keys. Constraints and indexes have fixed names
- Breaking: `InMemDB` throws an error for SQL, before it returned an empty list
- Breaking: `InMemDB` searches like the SQL databases: `like`, `startsWith` and `endsWith` ignore the case, `not` and `notIn` do not find `null`, and unknown fields throw an error
- Breaking: `ICoreEntityHandler` has more functions. `CoreDBCon` and `CoreDBPrefab` bring them along
- Breaking: caches return copies. Before, a change of an object from `InMemCache` also changed the cache
- Breaking: `ICoreCache` has more functions, `CoreCache` brings them along. `InMemCache` no longer has `keyMap` and `eMap`
- Breaking: `notIn` with `null` in its list ignores it, before SQL databases found nothing
- `upsert` is a single step if the search has the fields of a unique constraint, so several calls at the same time no longer create the object twice
- `populate` returns `null` in the field if the object does not exist
- Fields with the `dataType` `serial` can be `null` in a new object, the database sets the next number
- The README describes installation, use and settings, and links to the new documentation
### Fixed
- The entity cache is cleared after a change instead of before it. Somebody who read at the same moment could put the old object back, and it stayed there
- An error in `loop()` of a `CoreLoopService` no longer ends the process, it is logged and the next run is planned
- `CoreLoopService.stop()` no longer waits forever if `loop()` did not call `next()`
- `stopService` stops a `CoreLoopService` between two runs and services that were started with their module, before it returned `null` and they went on
- `startService` starts a `CoreLoopService` again after it was stopped
- `CoreCachedFc` no longer blocks forever after an error
- `CoreCryptoClient.clientFromPW()` returns a client instead of always throwing an error
- The entity cache also works if the cache is set after the entities are registered, and the core module caches its keys
- `InMemDB` sorts by all fields of `order` and compares dates in a search
- A start that failed while creating the database no longer leaves an incomplete one behind that the next start takes for complete
- Security: databases with `CoreSQLCon` check `order`, `limit` and `offset` of a list. Before, they went into the SQL as they were, so values from a request could inject SQL. Unknown fields and numbers that are not whole throw an error
- Fields with upper case letters in their name, such as `startsAt`, are no longer missing in objects from PostgreSQL
- `populate` and `populateMany` find the entity, before they always failed with objects from a SQL database
- `InMemDB` uses `offset` without a `limit`
- `overrideGlobalConsoleLog` works. Before, every `console.log` failed with `Maximum call stack size exceeded`, and only the first value was logged
- `XUtil.getTimeStamp()`, and with it the log, showed one minute too many

## [3.0.0] - 2026-08-22
Contains breaking changes, see [MIGRATION.md](MIGRATION.md).
### Added
- `AdvancedLogger`: writes the log to files, as text or JSON, and starts a new file when one gets too large
- `queryScript` on database connections: runs a query and returns its rows
- `EnvStore.gf`: path of a global folder
- `ProgressBar` and `Log`, usable without a kernel
- `XUtil.promiseWithTimeout` and `Type.isObject`
- `XUtil.downloadFile` follows redirects and accepts a file extension
- `XUtil.numPrint` accepts a length
### Changed
- Breaking: no default export any more, use `import { CoreKernel }`
- Breaking: `execScripts(list)` is now `runScripts(...list)`
- Breaking: `CoreDBCon` and `IDataBase` have an additional type parameter for the metadata of a query
- Breaking: the test helpers moved to `@grandlinex/core/dev` and use vitest instead of jest, `JestLib` is now `TestLib`
- Breaking: `XUtil.createFolderIfNotExist` returns `false` if the folder already existed
### Fixed
- `XUtil.downloadFile` resolves only after the file is completely written
### Removed
- Bun is no longer listed as a supported engine

## [2.0.0] - 2026-06-02
Contains breaking changes, see [MIGRATION.md](MIGRATION.md).
### Added
- `count`, `exists`, `upsert` and `findOrCreate` for entities
- `populate` and `populateMany`: load the entity behind a foreign key
- Search modes `startsWith`, `endsWith`, `in`, `notIn`, `between`, `isNull` and `isNotNull`
- Events can carry a payload: `triggerEvent(event, payload)`
- Options `globalFolder` and `overrideGlobalConsoleLog`
- `EnvStore` works without a logger
### Changed
- Breaking: the default data folder is `data/config/<appName>` in the working directory instead of the home directory
- Breaking: `getChildModule` and `getEntityWrapper` throw an error if nothing is found
- Breaking: `CoreTriggerService` calls `onTrigger(payload)` instead of `start()`
- Breaking: `createObject` takes an entity instead of its properties
- Breaking: database connections must implement `countEntity`
- Breaking: changed arguments of `EntityValidator`, `TestKernel` and `TestContext`
- The error for an invalid entity names the invalid fields
### Removed
- Breaking: `XUtil.setupEnvironment`

## [1.3.1] - 2026-01-06
### Fixed
- `XUtil.calcDirSize` and `BackgroundService`: small cleanups after 1.3.0

## [1.3.0] – 2026‑01‑06 
### Added
- **`XUtil.calcDirSize`** – Recursively calculates the size of a directory, optionally excluding file names.
- Extensive JSDoc documentation across core modules (`BackgroundService`, `GKey`, `Executable`, `XUtil`, `CoreElement`, etc.).
- `CoreClient` constructor now takes only a module instance; the channel name is derived automatically.

### Changed
- `CoreKernelExtension.getExtension` and `CoreKernelModule.getBridgeModule` now throw explicit errors instead of returning `undefined`.
- Updated `CoreDBUpdate.perform` signature and renamed the abstract method accordingly.
- Bumped Node and Bun engine requirements (`node >=22`, `bun >=1.3.5`).
- Updated TypeScript, Typedoc, and Jest to latest 5.9.3 / 0.28.15 / 29.7.0.
- Minor typos and type refinements across the codebase.

### Fixed
- Corrected missing `long` data type handling in `EntityValidator`.
- Fixed typo in `CoreError` documentation.

### Removed
- No removal in this release; the feature set is entirely additive or refactored.
 
## [1.2.0] - 2025-08-22
### Added
- Option `folderCreateSkip`: start without creating the data folders
- `CoreKernelExtension.stop`: extensions are stopped together with the kernel

## [1.1.0] - 2025-08-20
### Added
- Executable class
- CoreKernel Extension
### Changed
- Update Dependencies
- Update Logger level implementation
- Update Database search interface for more complex queries
## [1.0.1] - 2024-07-30
### Fixed
- Bulk operation without cache return zero elements
## [1.0.0] - 2024-07-30
### Added
- Bulk operation for orm
- CoreTimeCache
### Changed
- Update Dependencies
- Rename trigger to event `KernelTrigger -> KernelEvent`
### Removed
- Remove CoreDBJoin.ts
- Remove code smells
## [0.32.0]

### Changed
- Option to disable timestamp for default logger
- XUtils exec can now print stdout and stderr on run
- EnvStore now can be used without kernel

## [0.31.0]

### Added
- Extend type interface for kernel
- Default logger now can print objects
### Changed
- Update dependencies

## [0.30.0]

### Added
- Hybrid Package cjs + mjs
- export ts-config
### Changed
- reorganize jest test lib

## [0.28.0]

### Added
- CClient TimeSavePWValidation

### Fixed
- Validator bug

## [0.27.0]

### Added
- CMap - Map interface extension. 
- CoreSemaphor - Semaphore like interface for special synchronisation cases.
- CachedFC - Time based cache function
- exec - Promise based child_process spawn interface
### Fixed
- The `createFolderIfNotExist` now creates directories recursively 

## [0.26.0]

### Added
- Env Store now can load from process env.
- More colorful default logger 
### Fixed
- Move developing logs to verbose/debug log channel 

### Update
- Dependency update 

## [0.24.0]

### Added
- core entity join 
- kernel trigger service
### Fixed
- Test script fix for mod size
- more interfaces for core elements

## [0.22.0]

### Breaking Changes
- Entity_ID is now from type `string`

### Added 
- exportable jest test
- add uuid DataType
- core base module
- keystore is now feature in core package 

### Fixed
- **InMemDb**:
  - Close bug with object listing offset

## [0.21.0]

### Changed
- change entity query interface to object parameter 
  - add offset to entity query interface

## [0.20.0]

### Changed
- fixed CoreDBPrefab
  - now trigger correctly `initPrefabDB` on new db
## [0.19.0] 

### Changed
- update EntityColumnInterface
  - Datatype must now be set for column
## [0.18.0] 

### Changed
- update Module interfaces
- the module getter now throw exception instead of null
- update dev dependencies
### Fixed
- fix many spelling issues
- InMemDb ID Bug 

## [0.17.3] - 2022-01-03

### Fixed 
- Add missing module exports 
 
All notable changes to this project will be documented in this file.
## [0.17.2] - 2022-01-03

### Fixed 
- Fix Core kernel interface (BREAKING)
 
## [0.17.1] - 2022-01-03

### Fixed 
- Add async init function for DbPrefab
- DbPrefab is now abstract

## [0.17.0] - 2022-01-03

### Added 
- Log level -> set  StoreGlobal.GLOBAL_LOG_LEVEL {VERBOSE,DEBUG,WARN,INFO,ERROR,SILENT}
- Array Load for add action/service
- Add Db Prefab/Facade
- DB getEntityMeta

## [0.16.2] - 2021-12-07

### Added 
- Env Store globals 
- Os globals 
- Arch globals 
### Fixed
- InMemCache fix 

## [0.16.1] - 2021-12-06

### Fixed
- Wrapper Entity interface for order result

## [0.16.0] - 2021-12-06

### Added
- Extending entityList interface 
  - result can now be ordered by `ASC` or `DESC`
  - (optinal) schema name for `foreignKey`
- Caching for entities
- InMemCache
### Changed
- Restructure entity module
## [0.15.1] - 2021-12-06
### Added
- CoreError # log to error log channel
### Changed
- Interface for entity update 
- Better interfaces for entity constructor
- Update InMemDb

## [0.15.0] - 2021-12-02
### Added
- Add Changelog
- Add ORM System 
- Add reflection Typescript feature (for ORM)
````json
 {
  "dependencies": {
    "reflect-metadata": "^0.1.13"
  }
}
````

### Changed
- Change tsconfig.json enable decorator feature 
````json
 {
  "experimentalDecorators": true,
  "emitDecoratorMetadata": true
}
````


### Removed
- outdated env file 

### Fixed
> nothing 

