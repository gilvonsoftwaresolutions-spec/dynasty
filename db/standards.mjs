// Constraint and index standards, and a description of a schema (task 218, Module 22).
// Both ignore what belongs to PostgreSQL itself or to an extension such as PostGIS.

const extensionOwns = (catalog, oid) =>
  `EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${catalog}'::regclass
     AND d.objid = ${oid} AND d.deptype = 'e')`;

const OWN_SCHEMA = `n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'`;

/** Our own tables. */
const TABLES = `SELECT c.oid, c.relname, n.nspname FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND ${OWN_SCHEMA} AND NOT ${extensionOwns('pg_class', 'c.oid')}`;

const RULES = [
  [
    'has no primary key',
    `SELECT t.relname AS subject FROM t
     WHERE NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = t.oid AND k.contype = 'p')`,
  ],
  [
    'is a foreign key with no index that starts with its columns',
    `SELECT k.conname AS subject FROM t JOIN pg_constraint k ON k.conrelid = t.oid
     WHERE k.contype = 'f' AND NOT EXISTS (
       SELECT 1 FROM pg_index i WHERE i.indrelid = t.oid AND i.indisvalid AND i.indpred IS NULL
         AND (string_to_array(i.indkey::text, ' ')::smallint[])[1:cardinality(k.conkey)] @> k.conkey)`,
  ],
  [
    'must be named after its table, as <table>_<purpose>',
    `SELECT k.conname AS subject FROM t JOIN pg_constraint k ON k.conrelid = t.oid
       WHERE NOT starts_with(k.conname, t.relname || '_')
     UNION
     SELECT c.relname FROM t JOIN pg_index i ON i.indrelid = t.oid
       JOIN pg_class c ON c.oid = i.indexrelid
       WHERE NOT starts_with(c.relname, t.relname || '_')`,
  ],
  [
    'are indexes on the same thing, keep one',
    `SELECT string_agg(c.relname, ' and ' ORDER BY c.relname) AS subject
     FROM t JOIN pg_index i ON i.indrelid = t.oid JOIN pg_class c ON c.oid = i.indexrelid
     GROUP BY t.oid, c.relam, i.indkey::text, i.indclass::text, i.indcollation::text,
       i.indoption::text, pg_get_expr(i.indexprs, t.oid), pg_get_expr(i.indpred, t.oid)
     HAVING count(*) > 1`,
  ],
  [
    'is left unvalidated or invalid',
    `SELECT k.conname AS subject FROM t JOIN pg_constraint k ON k.conrelid = t.oid
       WHERE NOT k.convalidated
     UNION
     SELECT c.relname FROM t JOIN pg_index i ON i.indrelid = t.oid
       JOIN pg_class c ON c.oid = i.indexrelid WHERE NOT i.indisvalid`,
  ],
];

/** One line for each broken standard. */
export async function standardsProblems(client) {
  const problems = [];
  for (const [rule, query] of RULES) {
    const { rows } = await client.query(`WITH t AS (${TABLES}) ${query} ORDER BY subject`);
    problems.push(...rows.map((row) => `${row.subject} ${rule}`));
  }
  return problems;
}

const PARTS = `
  WITH t AS (${TABLES})
  SELECT 'extension ' || extname AS line FROM pg_extension WHERE extname <> 'plpgsql'
  UNION ALL SELECT 'schema ' || n.nspname FROM pg_namespace n
    WHERE ${OWN_SCHEMA} AND NOT ${extensionOwns('pg_namespace', 'n.oid')}
  UNION ALL SELECT format('relation %s %s.%s %s', c.relkind, n.nspname, c.relname,
      CASE WHEN c.relkind IN ('v', 'm') THEN pg_get_viewdef(c.oid) END)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S') AND ${OWN_SCHEMA}
      AND c.relname <> 'schema_migrations' AND NOT ${extensionOwns('pg_class', 'c.oid')}
  UNION ALL SELECT format('column %s.%s %s notnull=%s default=%s', t.relname, a.attname,
      format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid))
    FROM t JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid = t.oid AND d.adnum = a.attnum
    WHERE t.relname <> 'schema_migrations'
  UNION ALL SELECT format('constraint %s.%s %s', t.relname, k.conname, pg_get_constraintdef(k.oid))
    FROM t JOIN pg_constraint k ON k.conrelid = t.oid WHERE t.relname <> 'schema_migrations'
  UNION ALL SELECT pg_get_indexdef(i.indexrelid) FROM t JOIN pg_index i ON i.indrelid = t.oid
    WHERE t.relname <> 'schema_migrations'
  UNION ALL SELECT pg_get_triggerdef(g.oid) FROM t JOIN pg_trigger g ON g.tgrelid = t.oid
    WHERE NOT g.tgisinternal
  UNION ALL SELECT format('function %s.%s(%s) %s', n.nspname, p.proname,
      pg_get_function_identity_arguments(p.oid), md5(p.prosrc))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE ${OWN_SCHEMA} AND NOT ${extensionOwns('pg_proc', 'p.oid')}
  UNION ALL SELECT format('type %s.%s %s %s', n.nspname, y.typname, y.typtype,
      (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
         FROM pg_enum e WHERE e.enumtypid = y.oid))
    FROM pg_type y JOIN pg_namespace n ON n.oid = y.typnamespace
    WHERE y.typtype IN ('e', 'd', 'r') AND ${OWN_SCHEMA}
      AND NOT ${extensionOwns('pg_type', 'y.oid')}`;

/** A sorted text description of the schema and how many rows each table holds. */
export async function snapshot(client) {
  const lines = (await client.query(PARTS)).rows.map((row) => row.line);
  const { rows: tables } = await client.query(TABLES);
  for (const { nspname, relname } of tables) {
    if (relname === 'schema_migrations') continue;
    const name = `${client.escapeIdentifier(nspname)}.${client.escapeIdentifier(relname)}`;
    const { rows } = await client.query(`SELECT count(*) AS total FROM ${name}`);
    lines.push(`rows ${nspname}.${relname} ${rows[0].total}`);
  }
  return lines.sort();
}
