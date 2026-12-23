const isTag = (value: object) => {
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0]!.startsWith('$');
};

function pack(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return { $bigint: String(value) };
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return { $number: String(value) };
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return { $date: value.getTime() };
  }
  if (value instanceof Uint8Array) {
    return { $bytes: Buffer.from(value).toString('base64') };
  }
  if (value instanceof Map || value instanceof Set) {
    throw new Error('A Map or Set cannot be cached, use an object or a list');
  }
  if (Array.isArray(value)) {
    return value.map(pack);
  }
  if ('toJSON' in value && typeof value.toJSON === 'function') {
    return pack(value.toJSON());
  }
  const out = Object.fromEntries(
    Object.entries(value).map(([key, el]) => [key, pack(el)]),
  );
  // An object that looks like one of the values above
  return isTag(value) ? { $: out } : out;
}

function unpackAll(value: object): unknown {
  return Object.fromEntries(
    // eslint-disable-next-line @typescript-eslint/no-use-before-define
    Object.entries(value).map(([key, el]) => [key, unpack(el)]),
  );
}

function unpack(value: any): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(unpack);
  }
  if (isTag(value)) {
    const [[tag, data]] = Object.entries<any>(value) as [[string, any]];
    switch (tag) {
      case '$bigint':
        return BigInt(data);
      case '$number':
        return Number(data);
      case '$date':
        return new Date(data ?? NaN);
      case '$bytes':
        return Buffer.from(data, 'base64');
      default:
        return unpackAll(data);
    }
  }
  return unpackAll(value);
}

/**
 * Turn a value into text for a cache. In contrast to JSON it keeps `Date`, `Buffer` and
 * `bigint`. Instances of classes become plain objects.
 */
export function encodeCacheValue(value: unknown): string {
  const text = JSON.stringify(pack(value));
  if (text === undefined) {
    throw new Error(`A value of the type ${typeof value} cannot be cached`);
  }
  return text;
}

/** The opposite of {@link encodeCacheValue}, every call returns a new copy */
export function decodeCacheValue<T = any>(text: string): T {
  return unpack(JSON.parse(text)) as T;
}
