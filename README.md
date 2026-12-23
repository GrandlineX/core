# GrandLineX Core

> Modules, services, entities and configuration. The base of every GrandLineX package

[![npm](https://img.shields.io/npm/v/@grandlinex/core?logo=npm)](https://www.npmjs.com/package/@grandlinex/core)
[![GitHub](https://img.shields.io/badge/GitHub-core-181717?logo=github)](https://github.com/GrandlineX/core)
[![License](https://img.shields.io/npm/l/@grandlinex/core)](LICENSE)

[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_core&metric=alert_status)](https://sonarcloud.io/summary/overall?id=GrandlineX_core)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_core&metric=coverage)](https://sonarcloud.io/summary/overall?id=GrandlineX_core)
[![Reliability](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_core&metric=reliability_rating)](https://sonarcloud.io/summary/overall?id=GrandlineX_core)
[![Security](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_core&metric=security_rating)](https://sonarcloud.io/summary/overall?id=GrandlineX_core)
[![Maintainability](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_core&metric=sqale_rating)](https://sonarcloud.io/summary/overall?id=GrandlineX_core)

**[Documentation](https://www.grandlinex.com/docs/packages/core/)** · [API reference](https://www.grandlinex.com/core/) · [Changelog](CHANGELOG.md) · [Migration](MIGRATION.md)

Part of [GrandLineX](https://www.grandlinex.com/), a modular TypeScript framework for servers and desktop apps.

> **Version 4 is an alpha version.** Install it with the tag `alpha`, without it npm installs
> the latest stable version. All GrandLineX packages need the same major and minor version.

## Install

```sh
npm install @grandlinex/core@alpha
```

Building a server or a desktop app? Install
[`@grandlinex/kernel`](https://www.npmjs.com/package/@grandlinex/kernel) or
[`@grandlinex/e-kernel`](https://www.npmjs.com/package/@grandlinex/e-kernel) instead. Both
export everything from `core`.

## Usage

A worker that runs a task every five seconds:

```ts
import { CoreKernel, CoreKernelModule, CoreLoopService } from '@grandlinex/core';

class HeartbeatService extends CoreLoopService {
  async loop() {
    this.info('still running');
  }
}

class WorkerModule extends CoreKernelModule<any, null, null, null, null> {
  async initModule() {
    this.addService(new HeartbeatService('heartbeat', 5000, this));
  }
}

class Worker extends CoreKernel<any> {
  constructor() {
    super({ appName: 'Worker', appCode: 'worker' });
    this.setBaseModule(new WorkerModule('worker', this));
  }
}

await new Worker().start();
```

`core` also has:

- entities, queries and updates for SQL databases, and `InMemDB` for tests
- caches, events, a queue, and services for repeated or triggered work
- settings from `.env`, encryption and a key store
- `@grandlinex/core/dev` with ready-made tests for modules, databases and caches

## License

[BSD-3-Clause](LICENSE)
