import type { QInterfaceSearch } from '../../lib';
import type CoreEntityWrapper from '../CoreEntityWrapper';

/**
 * The values of one field, to be used with the modes `in` and `notIn`. Created by
 * `select` of an entity wrapper.
 *
 * @template V - Type of the values
 */
export default class SubQuery<V = any> {
  readonly wrapper: CoreEntityWrapper<any>;

  readonly field: string;

  readonly search: QInterfaceSearch<any>;

  /** Only for the types */
  declare readonly value: V;

  constructor(
    wrapper: CoreEntityWrapper<any>,
    field: string,
    search: QInterfaceSearch<any> = {},
  ) {
    this.wrapper = wrapper;
    this.field = field;
    this.search = search;
  }
}
