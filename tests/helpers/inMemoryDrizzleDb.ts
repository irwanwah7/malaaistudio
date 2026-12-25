import { getTableName, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

const pgDialect = new PgDialect();

type Row = Record<string, unknown>;

function tokenizeSql(sql: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')' || ch === ',') {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (ch === '"') {
      let ident = '';
      while (i < sql.length) {
        if (sql[i] === '"') {
          let j = i + 1;
          while (j < sql.length && sql[j] !== '"') j += 1;
          ident += sql.slice(i, j + 1);
          i = j + 1;
        } else {
          let j = i;
          while (j < sql.length && /[a-zA-Z0-9_*]/.test(sql[j])) j += 1;
          ident += sql.slice(i, j);
          i = j;
        }
        if (sql[i] === '.') {
          ident += '.';
          i += 1;
        } else {
          break;
        }
      }
      tokens.push(ident);
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      let lit = "'";
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          lit += "''";
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          lit += "'";
          j += 1;
          break;
        }
        lit += sql[j];
        j += 1;
      }
      tokens.push(lit);
      i = j;
      continue;
    }
    if (ch === '$' && /\d/.test(sql[i + 1] || '')) {
      let j = i + 1;
      while (j < sql.length && /\d/.test(sql[j])) j += 1;
      tokens.push(sql.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '<' && (sql[i + 1] === '>' || sql[i + 1] === '=')) {
      tokens.push(sql.slice(i, i + 2));
      i += 2;
      continue;
    }
    if ((ch === '!' || ch === '>') && sql[i + 1] === '=') {
      tokens.push(sql.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (ch === '=' || ch === '<' || ch === '>') {
      tokens.push(ch);
      i += 1;
      continue;
    }
    let j = i;
    while (j < sql.length && !/[\s(),=<>]/.test(sql[j])) j += 1;
    tokens.push(sql.slice(i, j));
    i = j;
  }
  return tokens;
}

function extractColName(tok: string): string {
  const parts = tok.split('.');
  const last = parts[parts.length - 1] || tok;
  return last.replace(/^"|"$/g, '');
}

function normalizeCmp(val: unknown): unknown {
  if (val instanceof Date) return val.getTime();
  return val;
}

function evalWhereExpr(expr: SQL | undefined, row: Row): boolean {
  if (!expr) return true;
  const { sql, params } = pgDialect.sqlToQuery(expr);
  const tokens = tokenizeSql(sql);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const resolveValue = (tok: string): unknown => {
    if (tok.startsWith('$')) {
      const idx = Number(tok.slice(1)) - 1;
      return params[idx];
    }
    if (tok.toLowerCase() === 'true') return true;
    if (tok.toLowerCase() === 'false') return false;
    if (tok.toLowerCase() === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(tok)) return Number(tok);
    if (tok.startsWith("'") && tok.endsWith("'")) {
      return tok.slice(1, -1).replace(/''/g, "'");
    }
    return tok;
  };

  function parseOr(): boolean {
    let left = parseAnd();
    while (peek()?.toLowerCase() === 'or') {
      consume();
      const right = parseAnd();
      left = left || right;
    }
    return left;
  }

  function parseAnd(): boolean {
    let left = parsePrimary();
    while (peek()?.toLowerCase() === 'and') {
      consume();
      const right = parsePrimary();
      left = left && right;
    }
    return left;
  }

  function parsePrimary(): boolean {
    const t = peek();
    if (!t) return true;
    if (t === '(') {
      consume();
      const res = parseOr();
      if (peek() === ')') consume();
      return res;
    }
    if (t.toLowerCase() === 'not') {
      consume();
      return !parsePrimary();
    }
    if (t.toLowerCase() === 'true') {
      consume();
      return true;
    }
    if (t.toLowerCase() === 'false') {
      consume();
      return false;
    }

    let colTok = consume();
    let lowerWrap = false;
    if (colTok.toLowerCase() === 'lower' && peek() === '(') {
      lowerWrap = true;
      consume(); // (
      colTok = consume();
      if (peek() === ')') consume();
    }
    const colName = extractColName(colTok);
    const rawRowVal = row[colName];
    const rowVal =
      lowerWrap && typeof rawRowVal === 'string' ? rawRowVal.toLowerCase() : rawRowVal;

    let op = (consume() || '').toLowerCase();
    let negated = false;
    if (op === 'not') {
      negated = true;
      op = (consume() || '').toLowerCase();
    }

    if (op === 'is') {
      const next = (consume() || '').toLowerCase();
      if (next === 'not') {
        consume(); // null
        return rowVal !== null && rowVal !== undefined;
      }
      return rowVal === null || rowVal === undefined;
    }

    if (op === 'in') {
      consume(); // (
      const vals: unknown[] = [];
      while (peek() && peek() !== ')') {
        const valTok = consume();
        if (valTok === ',') continue;
        vals.push(normalizeCmp(resolveValue(valTok)));
      }
      if (peek() === ')') consume();
      const normRow = normalizeCmp(rowVal);
      const matched = vals.some((v) => v === normRow);
      return negated ? !matched : matched;
    }

    const rhsTok = consume();
    const rhsVal = normalizeCmp(resolveValue(rhsTok));
    const lhsVal = normalizeCmp(rowVal);

    if (op === '=') return lhsVal === rhsVal;
    if (op === '<>' || op === '!=') return lhsVal !== rhsVal;
    if (op === '<') return (lhsVal as number | string) < (rhsVal as number | string);
    if (op === '<=') return (lhsVal as number | string) <= (rhsVal as number | string);
    if (op === '>') return (lhsVal as number | string) > (rhsVal as number | string);
    if (op === '>=') return (lhsVal as number | string) >= (rhsVal as number | string);

    throw new Error(`Unsupported SQL predicate in InMemoryDrizzleDb: op="${op}", sql="${sql}"`);
  }

  return parseOr();
}

function getPrimaryKeyColumn(tableName: string): string {
  if (tableName === 'pengaturan' || tableName === 'pengaturan_rahasia') return 'kunci';
  if (tableName === 'usulan_aktif_lock') return 'lock_key';
  return 'id';
}

export class InMemoryDrizzleDb {
  tables = new Map<string, Row[]>();

  reset() {
    this.tables.clear();
  }

  tableRows(name: string): Row[] {
    let arr = this.tables.get(name);
    if (!arr) {
      arr = [];
      this.tables.set(name, arr);
    }
    return arr;
  }

  seed(table: Parameters<typeof getTableName>[0], rows: Row[]) {
    const name = getTableName(table);
    this.tables.set(
      name,
      rows.map((r) => structuredClone(r))
    );
  }

  select(projection?: Record<string, { name?: string }>) {
    const self = this;
    return {
      from(table: Parameters<typeof getTableName>[0]) {
        const tableName = getTableName(table);
        let whereExpr: SQL | undefined;
        let limitNum: number | undefined;
        const orderSpecs: Array<{ col: string; desc: boolean }> = [];

        const run = (): Row[] => {
          let rows = self.tableRows(tableName).filter((r) => evalWhereExpr(whereExpr, r));
          if (orderSpecs.length > 0) {
            rows = [...rows].sort((a, b) => {
              for (const spec of orderSpecs) {
                const av = normalizeCmp(a[spec.col]);
                const bv = normalizeCmp(b[spec.col]);
                if (av === bv) continue;
                const cmp = (av as number | string) < (bv as number | string) ? -1 : 1;
                return spec.desc ? -cmp : cmp;
              }
              return 0;
            });
          }
          if (typeof limitNum === 'number') {
            rows = rows.slice(0, limitNum);
          }
          return rows.map((r) => {
            const cloned = structuredClone(r);
            if (!projection) return cloned;
            const out: Row = {};
            for (const [alias, colRef] of Object.entries(projection)) {
              const colName = colRef?.name || alias;
              out[alias] = cloned[colName];
            }
            return out;
          });
        };

        const builder = {
          where(expr: SQL) {
            whereExpr = expr;
            return builder;
          },
          orderBy(...exprs: SQL[]) {
            for (const expr of exprs) {
              try {
                const q = pgDialect.sqlToQuery(expr);
                for (const part of q.sql.split(',')) {
                  const trimmed = part.trim();
                  const descMatch = /\bdesc\s*$/i.test(trimmed);
                  const colMatch = trimmed.match(/"([^"]+)"\s*(?:asc|desc)?\s*$/i);
                  if (colMatch) {
                    orderSpecs.push({ col: colMatch[1], desc: descMatch });
                  }
                }
              } catch {
                // ignore order expression errors in memory mock
              }
            }
            return builder;
          },
          limit(n: number) {
            limitNum = n;
            return builder;
          },
          then<TResult1 = Row[], TResult2 = never>(
            onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
          ) {
            return Promise.resolve(run()).then(onfulfilled, onrejected);
          },
        };

        return builder;
      },
    };
  }

  insert(table: Parameters<typeof getTableName>[0]) {
    const self = this;
    const tableName = getTableName(table);
    const pkCol = getPrimaryKeyColumn(tableName);

    return {
      values(input: Row | Row[]) {
        const list = Array.isArray(input) ? input : [input];
        let mode: 'throw' | 'ignore' | 'update' = 'throw';
        let conflictCol = pkCol;
        let updateSet: Row = {};

        const execute = (): Row[] => {
          const rows = self.tableRows(tableName);
          const affected: Row[] = [];
          for (const rawItem of list) {
            const item = structuredClone(rawItem);
            if (!item.created_at) item.created_at = new Date();
            if (!item.updated_at) item.updated_at = new Date();
            const existingIdx = rows.findIndex((r) => r[conflictCol] === item[conflictCol]);
            if (existingIdx >= 0) {
              if (mode === 'ignore') continue;
              if (mode === 'update') {
                rows[existingIdx] = { ...rows[existingIdx], ...structuredClone(updateSet) };
                affected.push(structuredClone(rows[existingIdx]));
                continue;
              }
              throw new Error(`duplicate key value violates unique constraint (${tableName}.${conflictCol})`);
            }
            rows.push(item);
            affected.push(structuredClone(item));
          }
          return affected;
        };

        const builder = {
          onConflictDoNothing(opts?: { target?: { name?: string } }) {
            mode = 'ignore';
            if (opts?.target?.name) conflictCol = opts.target.name;
            return builder;
          },
          onConflictDoUpdate(opts: { target?: { name?: string }; set: Row }) {
            mode = 'update';
            if (opts?.target?.name) conflictCol = opts.target.name;
            updateSet = opts.set;
            return builder;
          },
          returning() {
            return Promise.resolve().then(execute);
          },
          then<TResult1 = void, TResult2 = never>(
            onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
          ) {
            return Promise.resolve()
              .then(() => {
                execute();
              })
              .then(onfulfilled, onrejected);
          },
        };
        return builder;
      },
    };
  }

  update(table: Parameters<typeof getTableName>[0]) {
    const self = this;
    const tableName = getTableName(table);

    return {
      set(patch: Row) {
        let whereExpr: SQL | undefined;
        const execute = (): Row[] => {
          const rows = self.tableRows(tableName);
          const affected: Row[] = [];
          for (let i = 0; i < rows.length; i += 1) {
            if (evalWhereExpr(whereExpr, rows[i])) {
              rows[i] = { ...rows[i], ...structuredClone(patch) };
              affected.push(structuredClone(rows[i]));
            }
          }
          return affected;
        };
        const builder = {
          where(expr: SQL) {
            whereExpr = expr;
            return builder;
          },
          returning() {
            return Promise.resolve().then(execute);
          },
          then<TResult1 = void, TResult2 = never>(
            onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
          ) {
            return Promise.resolve()
              .then(() => {
                execute();
              })
              .then(onfulfilled, onrejected);
          },
        };
        return builder;
      },
    };
  }

  delete(table: Parameters<typeof getTableName>[0]) {
    const self = this;
    const tableName = getTableName(table);
    let whereExpr: SQL | undefined;

    const execute = () => {
      const rows = self.tableRows(tableName);
      const remaining = rows.filter((r) => !evalWhereExpr(whereExpr, r));
      self.tables.set(tableName, remaining);
    };

    const builder = {
      where(expr: SQL) {
        whereExpr = expr;
        return builder;
      },
      then<TResult1 = void, TResult2 = never>(
        onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
      ) {
        return Promise.resolve().then(execute).then(onfulfilled, onrejected);
      },
    };
    return builder;
  }

  async execute(sqlExpr: SQL) {
    const { sql } = pgDialect.sqlToQuery(sqlExpr);
    if (sql.includes('SELECT 1')) {
      return { rows: [{ '?column?': 1 }] };
    }
    return { rows: [{ version: 'test-version' }] };
  }

  async transaction<T>(fn: (tx: this) => Promise<T>): Promise<T> {
    const snapshot = new Map<string, Row[]>();
    for (const [k, v] of this.tables.entries()) {
      snapshot.set(
        k,
        v.map((r) => structuredClone(r))
      );
    }
    try {
      return await fn(this);
    } catch (err) {
      this.tables = snapshot;
      throw err;
    }
  }
}
