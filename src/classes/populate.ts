import type { PopulatedResult } from '../lib';
import type CoreEntity from './CoreEntity';
import type CoreEntityWrapper from './CoreEntityWrapper';

/** Replace the keys in a field by the objects they refer to, with a single query */
export default async function populateFrom<
  E extends CoreEntity,
  F extends keyof E,
  Z extends CoreEntity,
>(
  entities: E[],
  field: F,
  target: CoreEntityWrapper<Z>,
  key: string,
): Promise<PopulatedResult<E, F, Z>[]> {
  const value = [...new Set(entities.map((e) => e[field]))].filter(
    (el) => el !== null && el !== undefined,
  );
  const result: Record<string, any>[] =
    value.length > 0
      ? await target.getObjList({
          search: { [key]: { mode: 'in', value } } as any,
        })
      : [];
  const found = new Map(result.map((el) => [el[key], el]));
  return entities.map((e) => ({
    ...e,
    [field]: found.get(e[field]) ?? null,
  })) as unknown as PopulatedResult<E, F, Z>[];
}
