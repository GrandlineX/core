import type { SQLDialect } from './SQLDialect';

/** Name of a table in SQL, see {@link sqlQuery} */
export class SQLName {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  toString(): string {
    return this.name;
  }
}

/** Turn a template into a query. Values become parameters, only names stay SQL. */
export function sqlQuery(
  dialect: SQLDialect,
  strings: TemplateStringsArray,
  values: unknown[],
): { exec: string; param: any[] } {
  const param: any[] = [];
  const exec = strings.reduce((sql, text, i) => {
    const value = values[i - 1];
    const part =
      value instanceof SQLName
        ? value.name
        : dialect.placeholder(param.push(dialect.toParam(value)));
    return `${sql}${part}${text}`;
  });
  return { exec, param };
}
