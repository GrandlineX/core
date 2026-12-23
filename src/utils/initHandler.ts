import type { ICoreKernelModule, ILogChannel, WorkLoad } from '../lib';
import CoreBridge from '../classes/CoreBridge';

/** Returns the first cycle of dependencies, for example ['a', 'b', 'a']. */
function findCycle(
  modList: ICoreKernelModule<any, any, any, any, any>[],
): string[] | null {
  const deps = new Map(
    modList.map((mod) => [mod.getName(), mod.getDependencyList()]),
  );
  const done = new Set<string>();
  const visit = (name: string, path: string[]): string[] | null => {
    if (path.includes(name)) {
      return [...path.slice(path.indexOf(name)), name];
    }
    if (done.has(name)) {
      return null;
    }
    for (const dep of deps.get(name) ?? []) {
      const cycle = visit(dep, [...path, name]);
      if (cycle) {
        return cycle;
      }
    }
    done.add(name);
    return null;
  };
  for (const name of deps.keys()) {
    const cycle = visit(name, []);
    if (cycle) {
      return cycle;
    }
  }
  return null;
}

export default async function initHandler(
  modList: ICoreKernelModule<any, any, any, any, any>[],
  logger: ILogChannel,
): Promise<void> {
  modList.forEach((src) => {
    src.getDependencyList().forEach((dep) => {
      const tar = modList.find((mod) => mod.getName() === dep);
      if (tar) {
        const bridge = new CoreBridge(src, tar);
        bridge.connect();
      } else {
        logger.error(`DEPENDING MOD NOT FOUND: ${dep}`);
        process.exit(4);
      }
    });
  });

  const cycle = findCycle(modList);
  if (cycle) {
    throw logger.lError(`Modules depend on each other: ${cycle.join(' => ')}`);
  }

  const workload: WorkLoad<any> = [];
  modList.forEach((action) => {
    workload.push(action.register());
  });

  await Promise.all(workload);
  const workloadStart: WorkLoad<any> = [];
  modList.forEach((action) => {
    if (action?.start) {
      workloadStart.push(action.start());
    }
  });
  await Promise.all(workloadStart);
}
