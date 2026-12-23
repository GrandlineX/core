/**
 * Check a `limit` or `offset`, a text with a whole number is accepted as well
 */
export function toWholeNumber(
  name: string,
  value: unknown,
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const number =
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isSafeInteger(number)) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return number as number;
}

/** True if a search has no conditions, so everything matches */
export function isEmptySearch(search: Record<string, any>): boolean {
  return Object.entries(search).every(([key, value]) => {
    if (!Array.isArray(value)) {
      return false;
    }
    return key === '$or' ? value.some(isEmptySearch) : value.length === 0;
  });
}

/** Alternatives of a search. The search often comes from a request. */
export function getAlternatives(value: unknown): Record<string, any>[] {
  if (
    !Array.isArray(value) ||
    value.some((el) => typeof el !== 'object' || el === null)
  ) {
    throw new Error('Invalid $or: it needs a list of conditions');
  }
  return value;
}
