import pg from 'pg';

/**
 * Everything the migrations define in a database, as comparable text: relations (tables,
 * partitions, indexes, sequences, views), columns, constraints, index definitions, types, routines,
 * triggers and installed extensions. Objects that belong to an extension (PostGIS's own tables
 * and functions) are left out; the extension itself is listed.
 */
export interface CatalogSnapshot {
  relations: string[];
  columns: string[];
  constraints: string[];
  indexes: string[];
  types: string[];
  routines: string[];
  triggers: string[];
  extensions: string[];
}

const NOT_EXTENSION_OWNED = (oidColumn: string, catalog: string) => `NOT EXISTS (
  SELECT 1 FROM pg_depend d
  WHERE d.classid = '${catalog}'::regclass AND d.objid = ${oidColumn} AND d.deptype = 'e'
)`;

const USER_SCHEMAS = `n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
  AND n.nspname NOT LIKE 'pg_temp%' AND n.nspname NOT LIKE 'pg_toast_temp%'`;

async function column(client: pg.Client, query: string): Promise<string[]> {
  const { rows } = await client.query<{ v: string }>(query);
  return rows.map((row) => row.v);
}

export async function snapshotCatalog(url: string): Promise<CatalogSnapshot> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return {
      relations: await column(
        client,
        `SELECT n.nspname || '.' || c.relname || ' (' || c.relkind::text || ')' AS v
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE ${USER_SCHEMAS} AND c.relkind IN ('r', 'p', 'i', 'I', 'S', 'v', 'm')
           AND ${NOT_EXTENSION_OWNED('c.oid', 'pg_class')}
         ORDER BY 1`,
      ),
      columns: await column(
        client,
        `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
                || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
                || coalesce(' DEFAULT ' || pg_get_expr(ad.adbin, ad.adrelid), '') AS v
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
         WHERE ${USER_SCHEMAS} AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
           AND ${NOT_EXTENSION_OWNED('c.oid', 'pg_class')}
         ORDER BY 1`,
      ),
      constraints: await column(
        client,
        `SELECT c.relname || ': ' || con.conname || ' ' || pg_get_constraintdef(con.oid) AS v
         FROM pg_constraint con
         JOIN pg_class c ON c.oid = con.conrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE ${USER_SCHEMAS} AND ${NOT_EXTENSION_OWNED('c.oid', 'pg_class')}
         ORDER BY 1`,
      ),
      indexes: await column(
        client,
        `SELECT pg_get_indexdef(i.indexrelid) AS v
         FROM pg_index i
         JOIN pg_class c ON c.oid = i.indrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE ${USER_SCHEMAS} AND ${NOT_EXTENSION_OWNED('c.oid', 'pg_class')}
         ORDER BY 1`,
      ),
      types: await column(
        client,
        `SELECT t.typname || ' ' || coalesce(
                  (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
                   FROM pg_enum e WHERE e.enumtypid = t.oid), t.typtype::text) AS v
         FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
         WHERE ${USER_SCHEMAS} AND t.typtype IN ('e', 'd', 'c')
           AND (t.typtype <> 'c' OR EXISTS (
             SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind = 'c'))
           AND ${NOT_EXTENSION_OWNED('t.oid', 'pg_type')}
         ORDER BY 1`,
      ),
      routines: await column(
        client,
        `SELECT pg_get_functiondef(p.oid) AS v
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE ${USER_SCHEMAS} AND ${NOT_EXTENSION_OWNED('p.oid', 'pg_proc')}
         ORDER BY 1`,
      ),
      triggers: await column(
        client,
        `SELECT pg_get_triggerdef(t.oid) AS v
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE NOT t.tgisinternal AND ${USER_SCHEMAS}
         ORDER BY 1`,
      ),
      extensions: await column(client, `SELECT extname AS v FROM pg_extension ORDER BY 1`),
    };
  } finally {
    await client.end();
  }
}

/** Runs one query on a fresh connection (for checks outside Drizzle). */
export async function queryOnce<T extends pg.QueryResultRow>(
  url: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}
