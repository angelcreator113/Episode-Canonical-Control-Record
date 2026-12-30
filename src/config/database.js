// ============================================================================
// DATABASE CONFIGURATION
// ============================================================================
// Placeholder for database connection logic
// Will be implemented in Phase 1

const { Pool } = require('pg');
const { resolvePoolTarget } = require('./resolveDbConfig');

let pool = null;

const getPool = () => {
  if (!pool) {
    // Host, port, database name and SSL come from the shared
    // configuration-resolution contract (config/resolveDbConfig.js), the same
    // one config/sequelize.js uses, so a pre-start check can read this Pool's
    // target without constructing it. The precedence is unchanged:
    // DATABASE_URL first, then the discrete settings with these defaults.
    const target = resolvePoolTarget(process.env);
    const sslConfig = process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false;
    const baseConfig = {
      max: parseInt(process.env.DATABASE_POOL_MAX || 10),
      min: parseInt(process.env.DATABASE_POOL_MIN || 2),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
      client_encoding: 'UTF8',
      ssl: sslConfig,
    };

    if (process.env.DATABASE_URL) {
      // Strip sslmode and channel_binding from connection string — we set ssl explicitly
      baseConfig.connectionString = process.env.DATABASE_URL
        .replace(/[?&]sslmode=[^&]*/g, '')
        .replace(/[?&]channel_binding=[^&]*/g, '')
        .replace(/\?$/, ''); // clean trailing ? if all params were stripped
    } else {
      baseConfig.host = target.host;
      baseConfig.port = target.port;
      baseConfig.database = target.database;
      // No built-in login: an unset DB_USER / DB_PASSWORD is left to pg's
      // own defaults (PGUSER / PGPASSWORD), never a guessed account.
      baseConfig.user = process.env.DB_USER || undefined;
      baseConfig.password = process.env.DB_PASSWORD || undefined;
    }

    pool = new Pool(baseConfig);

    pool.on('error', (err) => {
      console.error('Unexpected error on idle client', err);
    });

    // Set encoding on every new client connection
    pool.on('connect', (client) => {
      client.query('SET CLIENT_ENCODING TO UTF8;');
    });
  }

  return pool;
};

const closePool = async () => {
  if (pool) {
    await pool.end();
    pool = null;
  }
};

module.exports = {
  getPool,
  closePool,
};
