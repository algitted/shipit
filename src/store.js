import pg from 'pg';

// $1 and $2 are placeholders: user input is sent as data, never as SQL.
export function createStore(config, logger) {
  const pool = new pg.Pool({ ...config, max: 5, connectionTimeoutMillis: 3000 });
  // Without this handler, a dropped idle connection would crash the process.
  pool.on('error', (err) => logger.error({ err }, 'idle database connection lost'));

  return {
    ping: () => pool.query('SELECT 1 FROM releases LIMIT 1'),
    list: async () =>
      (await pool.query('SELECT id, service, version, created_at FROM releases ORDER BY id DESC LIMIT 50')).rows,
    add: async (service, version) =>
      (
        await pool.query(
          'INSERT INTO releases (service, version) VALUES ($1, $2) RETURNING id, service, version, created_at',
          [service, version],
        )
      ).rows[0],
    close: () => pool.end(),
  };
}
