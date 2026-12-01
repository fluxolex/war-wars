// Trwałość na hostingach z ulotnym dyskiem (np. Heroku): gdy ustawiono DATABASE_URL,
// cały plik SQLite jest odtwarzany z Postgresa przy starcie i zapisywany z powrotem
// po zmianach (co kilka sekund) oraz przy zamykaniu procesu.
import fs from 'node:fs';

const url = process.env.DATABASE_URL;
export const enabled = Boolean(url);

let pool = null;
let dirty = false;
let saving = null;

async function getPool() {
  if (!pool) {
    const { default: pg } = await import('pg');
    const local = /localhost|127\.0\.0\.1/.test(url);
    // parametry SSL z adresu (np. ?sslmode=require z Neon/Supabase) nadpisałyby ustawienie poniżej – usuwamy je
    const clean = new URL(url);
    for (const k of ['sslmode', 'sslrootcert', 'channel_binding']) clean.searchParams.delete(k);
    pool = new pg.Pool({ connectionString: clean.toString(), ssl: local ? false : { rejectUnauthorized: false }, max: 2 });
    await pool.query(`CREATE TABLE IF NOT EXISTS ww_snapshot (
      id INTEGER PRIMARY KEY, data BYTEA NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  }
  return pool;
}

export async function restore(file) {
  if (!enabled) return;
  const p = await getPool();
  const { rows } = await p.query('SELECT data FROM ww_snapshot WHERE id = 1');
  if (rows[0]) {
    for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) fs.rmSync(f, { force: true });
    fs.writeFileSync(file, rows[0].data);
    console.log(`Przywrócono bazę z Postgresa (${rows[0].data.length} B).`);
  }
}

export const markDirty = () => { dirty = true; };

async function save(file) {
  if (!enabled || !dirty) return;
  if (saving) return saving;
  dirty = false;
  saving = (async () => {
    try {
      const data = fs.readFileSync(file);
      const p = await getPool();
      await p.query(`INSERT INTO ww_snapshot (id, data, updated_at) VALUES (1, $1, now())
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [data]);
    } catch (e) {
      dirty = true;
      console.error('Nie udało się zapisać bazy do Postgresa:', e.message);
    } finally {
      saving = null;
    }
  })();
  return saving;
}

export function startAutosave(file, intervalMs = 5000) {
  if (!enabled) return;
  setInterval(() => save(file), intervalMs).unref();
  const shutdown = async (sig) => {
    console.log(`${sig}: zapisuję bazę…`);
    if (saving) await saving;
    await save(file);
    process.exit(0);
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}
