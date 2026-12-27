/* eslint-disable no-console */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

// Only load .env if not running via PM2 with ecosystem config
if (!process.env.PM2_HOME) {
  require('dotenv').config();
  console.log('📋 Loaded environment from .env file');
} else {
  console.log('📋 Using PM2 environment variables');
}

console.log('🚀 Starting application... [VERSION 2026-01-23-19:25]');
console.log('🔍 This log confirms latest code is running!');

// AI Cost Tracking — patches Anthropic SDK before any routes load
require('./services/aiCostTracker');
// AI Response Cache — caches identical non-creative calls in Redis (must load after cost tracker)
require('./services/aiResponseCache');

console.log('📋 Environment:', process.env.NODE_ENV || 'development');
console.log('📋 Database URL:', process.env.DATABASE_URL ? '***SET***' : '❌ NOT SET');
console.log('📋 Port:', process.env.PORT || 3002);
console.log('📋 DB_HOST:', process.env.DB_HOST || 'NOT SET');
console.log('📋 DB_USER:', process.env.DB_USER || 'NOT SET');
console.log('📋 DB_NAME:', process.env.DB_NAME || 'NOT SET');
console.log('📋 DB_SSL:', process.env.DB_SSL || 'NOT SET');

const app = express();

// Trust the first proxy (nginx) so X-Forwarded-For is used for rate limiting
// Required for express-rate-limit behind reverse proxy
app.set('trust proxy', 1);

// ============================================================================
// DATABASE INITIALIZATION
// ============================================================================
console.log('📦 Loading database models...');
let db;
try {
  db = require('./models');
  console.log('✅ Models loaded successfully');
} catch (err) {
  console.error('❌ FATAL: Failed to load models:', err.message);
  console.error('Stack:', err.stack);
  process.exit(1);
}

let isDbConnected = false;
const isOpenSearchReady = false;

// Initialize database - non-blocking, runs in background
if (process.env.NODE_ENV !== 'test') {
  console.log('🔌 Initializing database connection...');
  (async () => {
    try {
      await db.authenticate();
      console.log('✅ Database connection authenticated');

      // Migrations are handled by sequelize-cli db:migrate during deployment.
      // Running them again at app startup via Umzug causes partial state when
      // migrations fail mid-execution (tables half-created, missing columns).
      // The deploy pipeline now uses 'set -eo pipefail' to catch migration errors.

      // Check if DB sync is enabled via environment variable
      console.log('DEBUG: ENABLE_DB_SYNC =', process.env.ENABLE_DB_SYNC);
      console.log('DEBUG: DB_SYNC_FORCE =', process.env.DB_SYNC_FORCE);
      if (process.env.ENABLE_DB_SYNC === 'true') {
        // SAFETY: DB_SYNC_FORCE drops ALL tables and destroys ALL data
        // Block it unless CONFIRM_FORCE_SYNC is also set (double-opt-in)
        if (process.env.DB_SYNC_FORCE === 'true' && process.env.CONFIRM_FORCE_SYNC !== 'YES_DELETE_ALL_DATA') {
          console.error('🚨 DB_SYNC_FORCE=true is set but CONFIRM_FORCE_SYNC is not set!');
          console.error('🚨 Refusing to force-sync — this would DROP ALL TABLES and destroy all data.');
          console.error('🚨 Set CONFIRM_FORCE_SYNC=YES_DELETE_ALL_DATA if you really mean it.');
          console.log('⏭️  Skipping model sync (force-sync blocked by safety check)');
        } else {
          console.log('🔄 Syncing database models...');
          const syncOptions = {
            force: process.env.DB_SYNC_FORCE === 'true',
            alter: process.env.DB_SYNC_ALTER === 'true',
          };
          if (syncOptions.force) {
            console.warn('⚠️  FORCE SYNC ENABLED — all tables will be dropped and recreated!');
          }
          await db.sequelize.sync(syncOptions);
          console.log('✅ Database models synchronized');
        }
      } else {
        // Skip model sync - database already exists
        // Sync errors indicate schema mismatches that we don't want to auto-fix
        console.log('⏭️  Skipping model sync (database already initialized)');

        // F-App-1: schema auto-repair removed. Migrations are now the single source of schema truth.
      }

      isDbConnected = true;
    } catch (err) {
      console.error('❌ Database initialization error:', err.message);
      console.error('Full error:', err);
      // Don't exit - allow app to start in degraded mode
    }
  })();
} else {
  console.log('⏭️  Skipping database initialization (test mode)');
}

// ============================================================================
// PROCESS ERROR HANDLERS (Set up early)
// ============================================================================
process.on('unhandledRejection', (reason, _promise) => {
  // Suppress Redis ECONNREFUSED rejections — expected when Redis is unavailable
  const msg = reason?.message || String(reason);
  if (msg.includes('ECONNREFUSED') && msg.includes('6379')) return;
  if (msg.includes('stopped reconnecting')) return;
  console.error('❌ Unhandled Rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  }
});

// ============================================================================
// STARTUP LOGGING
// ============================================================================
console.log('🚀 Starting Episode Metadata API...');
console.log(`📦 Node version: ${process.version}`);
console.log(`🔧 Environment: ${process.env.NODE_ENV || 'development'}`);

// ============================================================================
// SECURITY & MIDDLEWARE
// ============================================================================
// Add a basic ping route BEFORE all middleware to test connectivity
app.get('/ping', (req, res) => {
  res.json({ pong: true, timestamp: new Date().toISOString() });
});

// Detect local-network IPs so mobile devices on the same LAN are allowed
const os = require('os');
function getLocalNetworkOrigins() {
  const origins = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        for (const port of [3000, 3002, 5173, 5174, 5175, 5176]) {
          origins.push(`http://${iface.address}:${port}`);
        }
      }
    }
  }
  return origins;
}

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5176',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:5175',
  'http://127.0.0.1:5176',
  'http://127.0.0.1:3000',
  'http://primepisodes.com',
  'https://primepisodes.com',
  'http://www.primepisodes.com',
  'https://www.primepisodes.com',
  'http://api.primepisodes.com',
  'https://api.primepisodes.com',
  'http://dev.primepisodes.com',
  'https://dev.primepisodes.com',
  'http://primepisodes-alb-1912818060.us-east-1.elb.amazonaws.com',
  'http://52.91.217.230',
  'http://3.94.166.174',
  ...getLocalNetworkOrigins(),
];

console.log('🌐 CORS allowed origins:', allowedOrigins);

const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests without origin (curl, server-to-server, mobile webviews)
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      console.log('❌ CORS Rejected - Origin:', origin);
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  // Idempotency-Key: Start Episode's retry protection (services/
  // startEpisodeIdempotency), which the pages send (Evoni, 2026-11-13). The
  // app calls the API from its own origin, where this list is not asked;
  // it is here so a build served from another allowed origin can still start.
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Remote-Token', 'Idempotency-Key'],
  exposedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 200,
};

// CORS MUST come BEFORE helmet
app.use(cors(corsOptions));

// Handle preflight requests for all routes
app.options(/(.*)/, cors());

// Debug request logging — development only
if (process.env.NODE_ENV !== 'production') {
  app.use((req, res, next) => {
    console.log(`\n🌍 INCOMING REQUEST: ${req.method} ${req.path}`);
    console.log(`   Original URL: ${req.originalUrl}`);
    next();
  });
}

app.use(
  helmet({
    contentSecurityPolicy: false, // Disable CSP for development to avoid content type issues
  })
);
// Important: express.json() should only parse request bodies, not affect response content-type
app.use(express.json({ limit: '10mb', type: 'application/json' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
// A request with no body leaves req.body undefined under Express 5, and a
// route that reads `const { x } = req.body` then throws (Evoni's Season Plan,
// 2026-10-25: "Cannot destructure property 'episode_number' of 'req.body'").
// Every route sees an empty object instead; a route that needs a body still
// checks for the fields it needs.
app.use((req, res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});

// ============================================================================
// AUTHENTICATION & AUTHORIZATION MIDDLEWARE
// ============================================================================
const { attachRBAC } = require('./middleware/rbac');
const { captureResponseData } = require('./middleware/auditLog');
const { requireAuth, authorize } = require('./middleware/auth');

// F-AUTH-1 FD-67 Option 1 (ruled 2026-09-02): the global optionalAuth mount
// that used to run here for every request was removed. Every route that
// relied on it for optional identity now carries its own explicit
// optionalAuth — see docs/audit/F-AUTH-1_FD67_Remedy_Implementation_2026-09-02.md.

// DEV MODE (uncomment to bypass authentication for testing)
// app.use((req, res, next) => {
//   req.user = { id: 'dev-user', email: 'dev@example.com', name: 'Dev User' };
//   next();
// });

// Attach RBAC info to request
app.use(attachRBAC);

// Capture response data for audit logging
app.use(captureResponseData);

// ADMIN by default for every state-changing API request (Evoni, 2026-11-15;
// middleware/adminWriteGuard). Mounted on /api ahead of every router, the
// legacy /api/* ones included, so a write route added later is an ADMIN's
// unless config/writeGuardManifest names it. ADMIN_WRITE_GUARD sets it:
// unset or 'off' does nothing, 'report' only logs, 'enforce' refuses.
app.use('/api', require('./middleware/adminWriteGuard').adminWriteGuard);

// Teleprompter phone remote (Teleprompter batch 3): mounted ahead of the
// global /api limiters, because the desktop asks for the phone's commands
// about every 700ms; teleprompterRemoteRoutes carries its own per-user and
// per-address limits. Its phone routes are token-authenticated (no account).
try {
  app.use('/api/v1/teleprompter-remote', require('./routes/teleprompterRemoteRoutes'));
  console.log('✓ Teleprompter remote routes loaded');
} catch (e) {
  console.error('✗ Failed to load teleprompter remote routes:', e.message);
}

// ============================================================================
// RATE LIMITING
// ============================================================================
const rateLimit = require('express-rate-limit');
const { refusedBy, markSignedIn, waitText } = require('./middleware/rateLimits');

// Global API rate limiter — generous for normal use, blocks abuse. Signed-in
// requests (a valid token) are not counted: her own page loads reached 500
// and then refused her sign-in (Evoni, 2026-10-23). Writes keep their own
// limit below either way.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500,                  // 500 signed-out requests per window per IP
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.rateLimitUser,
  handler: refusedBy('site', 'API_TOO_MANY_REQUESTS', (mins) =>
    `This device made too many requests while signed out. Try again in ${waitText(mins)}.`),
});
app.use('/api', markSignedIn, apiLimiter);

// Stricter limiter for write operations
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,      // 1 minute
  max: 60,                   // 60 writes per minute per IP
  standardHeaders: true,
  legacyHeaders: false,
  handler: refusedBy('writes', 'API_TOO_MANY_WRITES', (mins) =>
    `Too many saves in the last minute from this device. Try again in ${waitText(mins)}.`),
});
// The parts of a raw-clip upload are not counted as saves: a long take is
// 50+ parts of 8 MB, which a fast connection sends in under a minute
// (rawClipRoutes, Evoni 2026-10-27). They still need a signed-in user, and
// the signed-out limit above still applies to them.
const UPLOAD_PART_PATH = /^\/v1\/episode-clips\/[^/]+\/uploads\/[^/]+\/parts\/\d+$/;
// Apply to all mutating methods on /api
app.use('/api', (req, res, next) => {
  if (req.method === 'PUT' && UPLOAD_PART_PATH.test(req.path)) return next();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return writeLimiter(req, res, next);
  }
  next();
});

// ============================================================================
// HEALTH CHECK
// ============================================================================
// Public /health reports only status, database connected/disconnected, uptime,
// version and environment (Task #1999). The full diagnostic body (config, the
// database's name, counts, error text) is served only at /_diag/health, a path
// nginx never proxies (its /api and /health blocks don't match it; the SPA
// catch-all serves index.html instead), and only to a loopback request that
// carries no X-Forwarded-For. A loopback check cannot guard /health itself:
// nginx's `location /health` proxies without setting X-Forwarded-For, so a
// public request reaches Node from loopback looking local.
const PUBLIC_HEALTH_FIELDS = ['status', 'timestamp', 'uptime', 'version', 'environment', 'database'];
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// req.ip is not used: app.js sets trust proxy, so req.ip follows X-Forwarded-For.
function isLocalDiagnosticRequest(req) {
  return LOOPBACK_ADDRESSES.has(req.socket?.remoteAddress) && !req.headers['x-forwarded-for'];
}

async function collectHealth() {
  const health = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: process.env.API_VERSION || 'v1',
    environment: process.env.NODE_ENV || 'development',
    config: {
      DATABASE_URL: process.env.DATABASE_URL ? 'SET' : 'NOT SET',
      DB_HOST: process.env.DB_HOST || 'NOT SET',
      DB_NAME: process.env.DB_NAME || 'NOT SET',
      DB_SSL: process.env.DB_SSL || 'NOT SET',
    },
  };

  // Only check DB in non-test environment or if DB is available
  if (process.env.NODE_ENV !== 'test' || process.env.TEST_DATABASE_URL) {
    try {
      await db.sequelize.authenticate();
      health.database = 'connected';

      // Check if shows table exists and has data
      try {
        const [results] = await db.sequelize.query(
          "SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'shows')"
        );
        health.showsTableExists = results[0].exists;

        if (results[0].exists) {
          const [[countResult]] = await db.sequelize.query("SELECT COUNT(*) as count FROM shows WHERE deleted_at IS NULL");
          health.showCount = parseInt(countResult.count);
          const [[epResult]] = await db.sequelize.query("SELECT COUNT(*) as count FROM episodes WHERE deleted_at IS NULL");
          health.episodeCount = parseInt(epResult.count);
        }

        // Report current database
        const [[dbInfo]] = await db.sequelize.query("SELECT current_database() as db_name");
        health.currentDatabase = dbInfo.db_name;
      } catch (err) {
        console.error('[health] table check failed:', err.message);
        health.showsTableExists = false;
        health.tableCheckError = err.message;
      }
    } catch (error) {
      // Logged server-side so the detail stays in the pm2 log now that the
      // public response no longer carries it.
      console.error('[health] database check failed:', error.message);
      health.database = 'disconnected';
      health.databaseError = error.message;
      health.status = 'degraded';
      return { code: 503, health };
    }
  } else {
    health.database = 'skipped'; // In test mode without DB
  }

  return { code: 200, health };
}

app.get('/health', async (req, res) => {
  const { code, health } = await collectHealth();
  const body = {};
  for (const key of PUBLIC_HEALTH_FIELDS) {
    if (health[key] !== undefined) body[key] = health[key];
  }
  res.status(code).json(body);
});

// On the box only: curl localhost:<port>/_diag/health
app.get('/_diag/health', async (req, res) => {
  if (!isLocalDiagnosticRequest(req)) {
    return res.status(404).json({ error: 'Not found' });
  }
  const { code, health } = await collectHealth();
  res.status(code).json(health);
});

// Alias so /api/v1/health also works (nginx only proxies /api to backend)
app.get('/api/v1/health', (req, res) => res.redirect('/health'));

// Debug and seed endpoints are off unless explicitly enabled, and admin-only
// when they are (Evoni: "Disable by default and require explicit authorization
// for any diagnostic access"). SEC-6 (2026-10-29) gated /debug/env and
// /debug/data-check on NODE_ENV, but /debug/routes and /seed still mounted
// whenever NODE_ENV was not 'production', so a server started without it
// exposed the route list and route load errors. Now: ENABLE_DEBUG_ROUTES=true
// or ENABLE_SEED_ROUTES=true is required, NODE_ENV=production refuses both
// regardless, and every mounted route needs requireAuth + authorize(['ADMIN']).
const { diagnosticRoutesEnabled } = require('./utils/diagnosticRoutes');
const DEBUG_ROUTES_ENABLED = diagnosticRoutesEnabled('ENABLE_DEBUG_ROUTES');
const SEED_ROUTES_ENABLED = diagnosticRoutesEnabled('ENABLE_SEED_ROUTES');

if (DEBUG_ROUTES_ENABLED) {
  console.warn('⚠️  Debug routes mounted at /api/v1/debug (ENABLE_DEBUG_ROUTES=true; ADMIN only)');
  app.get('/api/v1/debug/env', requireAuth, authorize(['ADMIN']), (req, res) => {
    res.json({
      NODE_ENV: process.env.NODE_ENV,
      PORT: process.env.PORT,
      DATABASE_URL: process.env.DATABASE_URL ? '***SET***' : 'NOT SET',
      DB_SSL: process.env.DB_SSL,
      AWS_REGION: process.env.AWS_REGION,
      ENABLE_DB_SYNC: process.env.ENABLE_DB_SYNC || 'NOT SET',
      DB_SYNC_FORCE: process.env.DB_SYNC_FORCE || 'NOT SET',
      DB_SYNC_ALTER: process.env.DB_SYNC_ALTER || 'NOT SET',
      cwd: process.cwd(),
      __dirname,
    });
  });

  // Data diagnostic — check row counts across key tables
  app.get('/api/v1/debug/data-check', requireAuth, authorize(['ADMIN']), async (req, res) => {
    try {
      const tables = [
        'shows', 'episodes', 'scenes', 'assets', 'wardrobe',
        'world_events', 'franchise_knowledge', 'scene_sets',
      ];
      const counts = {};
      for (const table of tables) {
        try {
          const [[result]] = await db.sequelize.query(
            `SELECT COUNT(*) as total, COUNT(CASE WHEN deleted_at IS NOT NULL THEN 1 END) as soft_deleted FROM "${table}"`
          );
          counts[table] = { total: parseInt(result.total), soft_deleted: parseInt(result.soft_deleted) };
        } catch (e) {
          counts[table] = { error: e.message };
        }
      }

      // Check DB connection info
      const [[dbInfo]] = await db.sequelize.query(
        "SELECT current_database() as db_name, current_user as db_user, inet_server_addr() as server_addr, version() as pg_version"
      );

      res.json({
        timestamp: new Date().toISOString(),
        database: dbInfo,
        tableCounts: counts,
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
}

// Route load diagnostics tracker
const routeLoadResults = {};
function trackRouteLoad(name, loadFn) {
  try {
    const mod = loadFn();
    routeLoadResults[name] = { status: 'ok' };
    console.log(`✓ ${name} loaded`);
    return mod;
  } catch (e) {
    routeLoadResults[name] = { status: 'error', message: e.message, code: e.code };
    console.error(`✗ Failed to load ${name}:`, e.message);
    return (req, res) => res.status(500).json({ error: 'Routes not available', route: name, reason: e.message });
  }
}

if (DEBUG_ROUTES_ENABLED) {
  app.get('/api/v1/debug/routes', requireAuth, authorize(['ADMIN']), (req, res) => {
    const failed = Object.entries(routeLoadResults).filter(([,v]) => v.status === 'error');
    res.json({
      total: Object.keys(routeLoadResults).length,
      loaded: Object.keys(routeLoadResults).length - failed.length,
      failed: failed.length,
      details: routeLoadResults,
    });
  });
}

// ============================================================================
// AUTHENTICATION ROUTES
// ============================================================================
const authRoutes = trackRouteLoad('auth', () => require('./routes/auth'));
app.use('/api/v1/auth', authRoutes);

// ============================================================================
// API ROUTES
// ============================================================================
// Characters routes
const characterRoutes = trackRouteLoad('characters', () => require('./routes/characters'));

const episodeRoutes = trackRouteLoad('episodes', () => require('./routes/episodes'));

// /api/v1/thumbnails is retired (Evoni, 2026-10-22): no page called it, and its
// model's columns are not production's thumbnails table. The Studio's own routes
// are /api/v1/youtube-thumbnails.

const metadataRoutes = trackRouteLoad('metadata', () => require('./routes/metadata'));

const processingRoutes = trackRouteLoad('processing', () => require('./routes/processing'));

// Phase 2 routes (file storage, search, job management)
const filesRoutes = trackRouteLoad('files', () => require('./routes/files'));

const searchRoutes = trackRouteLoad('search', () => require('./routes/search'));

const jobsRoutes = trackRouteLoad('jobs', () => require('./routes/jobs'));

// Phase 2.5 routes (composite thumbnails)
const assetRoutes = trackRouteLoad('assets', () => require('./routes/assets'));

// Asset roles routes
const rolesRoutes = trackRouteLoad('roles', () => require('./routes/roles'));

const compositionRoutes = trackRouteLoad('compositions', () => require('./routes/compositions'));

const templateRoutes = trackRouteLoad('templates', () => require('./routes/templates'));

// Scene routes
const sceneRoutes = trackRouteLoad('scenes', () => {
  delete require.cache[require.resolve('./routes/scenes')];
  return require('./routes/scenes');
});


const sceneTemplateRoutes = trackRouteLoad('sceneTemplates', () => require('./routes/sceneTemplates'));

const sceneLibraryRoutes = trackRouteLoad('sceneLibrary', () => require('./routes/sceneLibrary'));

// Wardrobe routes
const wardrobeRoutes = trackRouteLoad('wardrobe', () => require('./routes/wardrobe'));

const wardrobeLibraryRoutes = trackRouteLoad('wardrobeLibrary', () => require('./routes/wardrobeLibrary'));

const outfitSetsRoutes = trackRouteLoad('outfitSets', () => require('./routes/outfitSets'));

const scriptsRoutes = trackRouteLoad('scripts', () => require('./routes/scripts'));

const footageRoutes = trackRouteLoad('footage', () => require('./routes/footage'));

const sceneLinksRoutes = trackRouteLoad('sceneLinks', () => require('./routes/sceneLinks'));

const scriptAnalysisRoutes = trackRouteLoad('scriptAnalysis', () => require('./routes/scriptAnalysis'));

// Phase 3A controllers (real-time notifications)
let notificationController, activityController, presenceController, socketController;

try {
  notificationController = require('./controllers/notificationController');
  console.log('✓ Notifications controller loaded');
} catch (e) {
  console.error('✗ Failed to load notifications controller:', e.message);
  notificationController = (req, res) =>
    res.status(500).json({ error: 'Controller not available' });
}

try {
  activityController = require('./controllers/activityController');
  console.log('✓ Activity controller loaded');
} catch (e) {
  console.error('✗ Failed to load activity controller:', e.message);
  activityController = (req, res) => res.status(500).json({ error: 'Controller not available' });
}

try {
  presenceController = require('./controllers/presenceController');
  console.log('✓ Presence controller loaded');
} catch (e) {
  console.error('✗ Failed to load presence controller:', e.message);
  presenceController = (req, res) => res.status(500).json({ error: 'Controller not available' });
}

try {
  socketController = require('./controllers/socketController');
  console.log('✓ Socket controller loaded');
} catch (e) {
  console.error('✗ Failed to load socket controller:', e.message);
  socketController = (req, res) => res.status(500).json({ error: 'Controller not available' });
}

// Audit logging routes
let auditLogsRoutes;
try {
  auditLogsRoutes = require('./routes/auditLogs');
  console.log('✓ Audit logs routes loaded');
} catch (e) {
  console.error('✗ Failed to load audit logs routes:', e.message);
  auditLogsRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Development seed routes
let seedRoutes;
try {
  seedRoutes = require('./routes/seed');
  console.log('✓ Seed routes loaded (mounted only with ENABLE_SEED_ROUTES=true)');
} catch (e) {
  console.error('✗ Failed to load seed routes:', e.message);
  seedRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Template Studio routes
let templateStudioRoutes;
try {
  templateStudioRoutes = require('./routes/templateStudio');
  console.log('✓ Template Studio routes loaded');
} catch (e) {
  console.error('✗ Failed to load Template Studio routes:', e.message);
  templateStudioRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Image Processing routes
let imageProcessingRoutes;
try {
  imageProcessingRoutes = require('./routes/imageProcessing');
  console.log('✓ Image Processing routes loaded');
} catch (e) {
  console.error('✗ Failed to load Image Processing routes:', e.message);
  imageProcessingRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Script Generator routes
let scriptGeneratorRoutes;
try {
  scriptGeneratorRoutes = require('./routes/scriptGenerator');
  console.log('✓ Script Generator routes loaded');
} catch (e) {
  console.error('✗ Failed to load Script Generator routes:', e.message);
  scriptGeneratorRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Edit Maps / AI Analysis routes
let editMapsRoutes;
try {
  editMapsRoutes = require('./routes/editMaps');
  console.log('✓ Edit Maps routes loaded');
} catch (e) {
  console.error('✗ Failed to load Edit Maps routes:', e.message);
  editMapsRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// ============================================================================
// ICON CUE TIMELINE SYSTEM ROUTES (Week 4 - Production System)
// ============================================================================

// Icon Cue routes (icon timeline management)
let iconCueRoutes;
try {
  iconCueRoutes = require('./routes/iconCues');
  console.log('✓ Icon Cue routes loaded');
} catch (e) {
  console.error('✗ Failed to load Icon Cue routes:', e.message);
  iconCueRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Cursor Path routes (cursor action timeline)
let cursorPathRoutes;
try {
  cursorPathRoutes = require('./routes/cursorPaths');
  console.log('✓ Cursor Path routes loaded');
} catch (e) {
  console.error('✗ Failed to load Cursor Path routes:', e.message);
  cursorPathRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Music Cue routes (music timeline)
let musicCueRoutes;
try {
  musicCueRoutes = require('./routes/musicCues');
  console.log('✓ Music Cue routes loaded');
} catch (e) {
  console.error('✗ Failed to load Music Cue routes:', e.message);
  musicCueRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Production Package routes (export bundles)
let productionPackageRoutes;
try {
  productionPackageRoutes = require('./routes/productionPackage');
  console.log('✓ Production Package routes loaded');
} catch (e) {
  console.error('✗ Failed to load Production Package routes:', e.message);
  productionPackageRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

// Icon Slot Mapping routes (icon role → slot mappings)
let iconSlotRoutes;
try {
  iconSlotRoutes = require('./routes/iconSlots');
  console.log('✓ Icon Slot routes loaded');
} catch (e) {
  console.error('✗ Failed to load Icon Slot routes:', e.message);
  iconSlotRoutes = (req, res) => res.status(500).json({ error: 'Routes not available' });
}

app.use('/api/v1/episodes', episodeRoutes);

// Timeline Data routes (scene composer & timeline editor)
const timelineDataRoutes = trackRouteLoad('timelineData', () => require('./routes/timelineData'));
app.use('/api/v1/episodes', timelineDataRoutes);

app.use('/api/v1/metadata', metadataRoutes);
app.use('/api/v1/processing-queue', processingRoutes);

// Admin routes for migrations/setup
const adminRoutes = trackRouteLoad('admin', () => require('./routes/admin'));
app.use('/api/v1/admin', adminRoutes);

// AI Usage / Cost Tracking routes
const aiUsageRoutes = trackRouteLoad('aiUsage', () => require('./routes/aiUsageRoutes'));
app.use('/api/v1/ai-usage', aiUsageRoutes);

// CFO Agent routes
const cfoAgentRoutes = trackRouteLoad('cfoAgent', () => require('./routes/cfoAgentRoutes'));
app.use('/api/v1/cfo', cfoAgentRoutes);

// Site Organizer Agent routes
const siteOrganizerRoutes = trackRouteLoad('siteOrganizer', () => require('./routes/siteOrganizerRoutes'));
app.use('/api/v1/site-organizer', siteOrganizerRoutes);

// Design Agent routes
const designAgentRoutes = trackRouteLoad('designAgent', () => require('./routes/designAgentRoutes'));
app.use('/api/v1/design-agent', designAgentRoutes);

// Start CFO Agent scheduler (runs audit every 6 hours automatically)
// CFO_SCHEDULER_ENABLED follows the repository's opt-out convention: on unless
// the value is exactly 'false'. Independent of the queue and post-release flags;
// switching it off affects this scheduler alone.
const { startScheduler: startCFO } = require('./services/cfoAgent');
if (process.env.NODE_ENV !== 'test' && process.env.CFO_SCHEDULER_ENABLED !== 'false') startCFO(6);

// Feed Scheduler routes + startup (auto-fills both Feed layers every 4 hours)
const feedSchedulerRoutes = trackRouteLoad('feedScheduler', () => require('./routes/feedSchedulerRoutes'));
app.use('/api/v1/feed-scheduler', feedSchedulerRoutes);
const { startScheduler: startFeedScheduler, setDb: setFeedDb } = require('./services/feedScheduler');
if (process.env.NODE_ENV !== 'test') {
  setFeedDb(db);
  startFeedScheduler(4, db);
}

// The Pulse's posting queue worker (Task #2968, services/pulseQueue.js): AI
// drafting runs only here, never in a request. Off unless the server sets
// PULSE_ENGINE_ENABLED=true (Evoni's .env change); never in tests.
if (process.env.PULSE_ENGINE_ENABLED === 'true' && process.env.NODE_ENV !== 'test') {
  require('./services/pulseEventPosting').registerHandlers();
  require('./services/pulseAmbient').registerHandlers();
  require('./services/pulseDms').registerHandlers();
  require('./services/pulseStorylines').registerHandlers();
  require('./services/pulseVoices').registerHandlers();
  require('./services/pulseQueue').start(db);
  // Ambient posts (Task #2971): planned hourly, only for shows whose ambient switch is on.
  require('./services/pulseAmbient').startScheduler(db);
  // Storyline beats (Task #2989): queued hourly once their story moment has come.
  require('./services/pulseStorylines').startScheduler(db);
  // Voice Profiles (Task #3070): hourly, a build is queued for each Active character with none.
  require('./services/pulseVoices').startScheduler(db);
  // The weekly recap (Task #3008): each hour, last week's draft if it has none (never AI; never published by itself).
  require('./services/pulseRecap').startScheduler(db);
  // World moments' press and trend posts (services/worldMoments): drafted here, never in a request.
  require('./services/worldMoments').registerHandlers();
}

// Release time (Character Consistency Engine step 6c, services/postRelease):
// each minute, drafts Evoni scheduled whose time has come go live. Not under
// the posting engine's switch (she chose each time herself); never in tests.
// POST_RELEASE_SCHEDULER_ENABLED follows the same opt-out convention and is
// independent of the other three controls.
if (process.env.NODE_ENV !== 'test' && process.env.POST_RELEASE_SCHEDULER_ENABLED !== 'false') require('./services/postRelease').startScheduler(db);

// Scheduled world moments (services/worldMoments; Evoni, 2026-10-18): the routes, and
// the automatic run, which starts only when the server sets WORLD_MOMENTS_ENABLED=true
// (Evoni's .env change) and drafts only for shows whose switch is on; never in tests.
try { app.use('/api/v1/world-moments', require('./routes/worldMomentsRoutes')); console.log('✓ World moments routes loaded at /api/v1/world-moments'); } catch (e) { console.error('✗ Failed to load World moments routes:', e.message); }
if (process.env.NODE_ENV !== 'test') require('./services/worldMoments').startScheduler(db);

// Phase 2 routes
app.use('/api/v1/files', filesRoutes);
app.use('/api/v1/search', searchRoutes);
app.use('/api/v1/jobs', jobsRoutes);

// Phase 2.5 routes (composite thumbnails)
app.use('/api/v1/assets', assetRoutes);
// Register the characters API route
app.use('/api/v1/characters', characterRoutes);
app.use('/api/v1/assets', imageProcessingRoutes); // Image processing endpoints
app.use('/api/v1/roles', rolesRoutes); // Asset roles registry
app.use('/api/v1/compositions', compositionRoutes);
app.use('/api/v1/templates', templateRoutes);

// DEBUG: Direct DB test route (disabled)
// Uncomment if you need to debug database directly
// const testDbDirectRoutes = require('./routes/test-db-direct');
// app.use('/api/v1/debug', testDbDirectRoutes);

// 🚨 DEBUG MIDDLEWARE - Log ALL requests to /api/v1/scenes* (disabled)
// app.use('/api/v1/scenes', (req, res, next) => {
//   console.log('\n🚨🚨🚨 REQUEST TO /api/v1/scenes*:');
//   console.log('  Method:', req.method);
//   console.log('  Path:', req.path);
//   console.log('  Full URL:', req.originalUrl);
//   console.log('  Query:', req.query);
//   console.log('  Params:', req.params);
//   next();
// });

// Scene routes
app.use('/api/v1/scenes', sceneRoutes);
app.use('/api/v1/scene-templates', sceneTemplateRoutes);

// Scene Library routes (new system)
app.use('/api/v1/scene-library', sceneLibraryRoutes);

// Marker routes (Phase 2 Timeline)
try {
  const markerRoutes = require('./routes/markers');
  app.use('/api/v1', markerRoutes);
  console.log('✓ Marker routes mounted (Phase 2)');
} catch (e) {
  console.error('✗ Failed to load marker routes:', e.message);
}

// Export routes (Phase 3 - Video Export System)
try {
  const exportRoutes = require('./routes/export');
  app.use('/api/v1', exportRoutes);
  console.log('✓ Export routes mounted (Phase 3)');
} catch (e) {
  console.error('✗ Failed to load export routes:', e.message);
}

// Phase 2.5 Animatic System routes
try {
  const beatRoutes = require('./routes/beats');
  const characterClipRoutes = require('./routes/character-clips');
  const audioClipRoutes = require('./routes/audio-clips');
  const animaticRoutes = require('./routes/animatic');
  app.use('/api/v1', beatRoutes);
  app.use('/api/v1', characterClipRoutes);
  app.use('/api/v1', audioClipRoutes);
  app.use('/api/v1', animaticRoutes);
  console.log('✓ Phase 2.5 Animatic System routes mounted');
} catch (e) {
  console.error('✗ Failed to load Animatic System routes:', e.message);
}

// Wardrobe routes
app.use('/api/v1/wardrobe', wardrobeRoutes);

// Wardrobe Library routes
app.use('/api/v1/wardrobe-library', wardrobeLibraryRoutes);

// Wardrobe Approval routes
try {
  const wardrobeApprovalRoutes = require('./routes/wardrobeApproval');
  app.use('/api/v1/episodes', wardrobeApprovalRoutes);
  console.log('✓ Wardrobe Approval routes loaded');
} catch (e) {
  console.error('✗ Failed to load wardrobe approval routes:', e.message);
}

// Evaluation routes (scoring engine)
const evaluationRoutes = trackRouteLoad('evaluation', () => require('./routes/evaluation'));
app.use('/api/v1', evaluationRoutes);

// D1 one-time coins reconciliation, ADMIN only (§8(y) Q9; Task #2250)
const coinReconciliationRoutes = trackRouteLoad('coinReconciliation', () => require('./routes/coinReconciliationRoutes'));
app.use('/api/v1', coinReconciliationRoutes);

// World Admin routes (dashboard, decisions, browse-pool)
const worldRoutes = trackRouteLoad('world', () => require('./routes/world'));
app.use('/api/v1', worldRoutes);

// World Events routes (event library CRUD + inject)
const worldEventRoutes = trackRouteLoad('worldEvents', () => require('./routes/worldEvents'));
app.use('/api/v1', worldEventRoutes);
// The show's weekly release schedule and each episode's release date (Evoni, 2026-10-25): requireAuth on every route.
const releaseScheduleRoutes = trackRouteLoad('releaseSchedule', () => require('./routes/releaseScheduleRoutes'));
app.use('/api/v1', releaseScheduleRoutes);
// Special episodes: bonus, two-parter, stand-alone (Evoni, 2026-10-26): requireAuth on every route, no AI.
const seasonSpecialsRoutes = trackRouteLoad('seasonSpecials', () => require('./routes/seasonSpecialsRoutes'));
app.use('/api/v1', seasonSpecialsRoutes);

// The public landing page's media slots (Task #2821). The admin routes are
// requireAuth + authorize(['ADMIN']); the one public read is its own file on
// its own path, so no other route becomes public
// (docs/reads/2026-10-10-website-content-read.md §1).
const websiteSlotRoutes = trackRouteLoad('websiteSlots', () => require('./routes/websiteSlots'));
app.use('/api/v1/website-slots', websiteSlotRoutes);
const publicSiteRoutes = trackRouteLoad('publicSite', () => require('./routes/publicSite'));
app.use('/api/v1/public', publicSiteRoutes);
// Audience polls, public side (Task #3005): no auth; one vote per browser and IP, hashed; its own limiter.
const publicPollRoutes = trackRouteLoad('publicPolls', () => require('./routes/publicPolls'));
app.use('/api/v1/public/polls', publicPollRoutes);
// The weekly Pulse recap, public side (Task #3008): published recaps only; no auth; its own limiter.
const publicRecapRoutes = trackRouteLoad('publicRecaps', () => require('./routes/publicRecaps'));
app.use('/api/v1/public/recaps', publicRecapRoutes);
// Shop the Look, public side (Task #3021): published looks only; no auth; its own limiter.
const publicLookRoutes = trackRouteLoad('publicLooks', () => require('./routes/publicLooks'));
app.use('/api/v1/public/looks', publicLookRoutes);

// Lala's everyday fits on The Pulse (Task #2922): requireAuth on every route.
const pulseFitRoutes = trackRouteLoad('pulseFits', () => require('./routes/pulseFits'));
app.use('/api/v1/pulse-fits', pulseFitRoutes);

// Reveals on The Pulse (Task #2938): reads requireAuth; writes requireAuth + ADMIN.
const pulseRevealRoutes = trackRouteLoad('pulseReveals', () => require('./routes/pulseReveals'));
app.use('/api/v1/pulse-reveals', pulseRevealRoutes);
const pulseFollowerRoutes = trackRouteLoad('pulseFollowers', () => require('./routes/pulseFollowers'));
app.use('/api/v1/pulse-followers', pulseFollowerRoutes);
// Post numbers in Review (Task #2954): reads requireAuth; decisions requireAuth + ADMIN.
const pulseNumberRoutes = trackRouteLoad('pulseNumbers', () => require('./routes/pulseNumbers'));
app.use('/api/v1/pulse-numbers', pulseNumberRoutes);
// Closeness changes in Review (Task #2983): reads requireAuth; decisions requireAuth + ADMIN.
const pulseClosenessRoutes = trackRouteLoad('pulseCloseness', () => require('./routes/pulseCloseness'));
app.use('/api/v1/pulse-closeness', pulseClosenessRoutes);
// Pulse profiles and who follows whom (Evoni, 2026-10-19): reads requireAuth; follows requireAuth + ADMIN.
const pulseFollowsRoutes = trackRouteLoad('pulseFollows', () => require('./routes/pulseFollowsRoutes'));
app.use('/api/v1/pulse-follows', pulseFollowsRoutes);
// The Pulse's story-time calendar (Task #2988): read only, requireAuth.
const pulseCalendarRoutes = trackRouteLoad('pulseCalendar', () => require('./routes/pulseCalendar'));
app.use('/api/v1/pulse-calendar', pulseCalendarRoutes);
// Voice Profiles (Task #2967): reads requireAuth; builds and edits requireAuth + ADMIN.
const pulseVoiceRoutes = trackRouteLoad('pulseVoices', () => require('./routes/pulseVoices'));
app.use('/api/v1/pulse-voices', pulseVoiceRoutes);
// Character voices that learn (Evoni, 2026-10-25): reads and signals requireAuth; learning and decisions requireAuth + ADMIN; learn + aiRateLimiter.
const characterVoiceRoutes = trackRouteLoad('characterVoice', () => require('./routes/characterVoiceRoutes'));
app.use('/api/v1/voice', characterVoiceRoutes);
// DMs on The Pulse (Task #2984): reads requireAuth; drafting (enqueue only) and decisions requireAuth + ADMIN.
const pulseDmRoutes = trackRouteLoad('pulseDms', () => require('./routes/pulseDms'));
app.use('/api/v1/pulse-dms', pulseDmRoutes);
// Storylines on The Pulse (Task #2989): reads requireAuth; planning requireAuth + ADMIN; suggest + aiRateLimiter.
const pulseStorylineRoutes = trackRouteLoad('pulseStorylines', () => require('./routes/pulseStorylines'));
app.use('/api/v1/pulse-storylines', pulseStorylineRoutes);
// Audience polls, Admin side (Task #3005): reads requireAuth; writes requireAuth + ADMIN.
const pulsePollRoutes = trackRouteLoad('pulsePolls', () => require('./routes/pulsePolls'));
app.use('/api/v1/pulse-polls', pulsePollRoutes);
// The weekly Pulse recap, Admin side (Task #3008): reads requireAuth; writes requireAuth + ADMIN.
const pulseRecapRoutes = trackRouteLoad('pulseRecaps', () => require('./routes/pulseRecaps'));
app.use('/api/v1/pulse-recaps', pulseRecapRoutes);
// Amazon order history onto wardrobe pieces (Task #3102): requireAuth + ADMIN; never coins.
const wardrobeOrderRoutes = trackRouteLoad('wardrobeOrders', () => require('./routes/wardrobeOrders'));
app.use('/api/v1/wardrobe-orders', wardrobeOrderRoutes);
// The Pulse's posting engine settings and queue (Task #2968): reads requireAuth; settings requireAuth + ADMIN.
const pulseEngineRoutes = trackRouteLoad('pulseEngine', () => require('./routes/pulseEngine'));
app.use('/api/v1/pulse-engine', pulseEngineRoutes);

// Event deliverables (Task #1814) — the Event Package's Terms area;
// /world/:showId/events/:eventId/deliverables[/:deliverableId]
try {
  const eventDeliverableRoutes = require('./routes/eventDeliverables');
  app.use('/api/v1', eventDeliverableRoutes);
  console.log('✓ Event deliverable routes loaded');
} catch (e) {
  console.error('✗ Failed to load event deliverable routes:', e.message);
}

// Deal pricing (deal build PR 3, Task #2341) — /deal-rates and
// /world/:showId/events/:eventId/propose-terms
try {
  const dealPricingRoutes = require('./routes/dealPricing');
  app.use('/api/v1', dealPricingRoutes);
  console.log('✓ Deal pricing routes loaded');
} catch (e) {
  console.error('✗ Failed to load deal pricing routes:', e.message);
}

// Itemised event costs (deal build PR 4, Task #2365) —
// /world/:showId/events/:eventId/costs[/:costId | /draft-extras]
try {
  const eventCostRoutes = require('./routes/eventCosts');
  app.use('/api/v1', eventCostRoutes);
  console.log('✓ Event cost routes loaded');
} catch (e) {
  console.error('✗ Failed to load event cost routes:', e.message);
}

// Event spending (the event cost split ruling, 2026-09-30) —
// /world/:showId/episodes/:episodeId/spending[/:lineId]
try {
  const episodeSpendingRoutes = require('./routes/episodeSpending');
  app.use('/api/v1', episodeSpendingRoutes);
  console.log('✓ Episode spending routes loaded');
} catch (e) {
  console.error('✗ Failed to load episode spending routes:', e.message);
}

// Reopen terms (Task #2378) — /world/:showId/events/:eventId/terms/
// reopen-eligibility | reopen | relock
try {
  const eventTermsReopenRoutes = require('./routes/eventTermsReopen');
  app.use('/api/v1', eventTermsReopenRoutes);
  console.log('✓ Event terms reopen routes loaded');
} catch (e) {
  console.error('✗ Failed to load event terms reopen routes:', e.message);
}

// World Studio routes (character ecosystem + intimate scene generator)
const worldStudioRoutes = trackRouteLoad('worldStudio', () => require('./routes/worldStudio'));
app.use('/api/v1', worldStudioRoutes);

// Career Goals routes (goal CRUD + sync + suggest-events)
try {
  const careerGoalRoutes = require('./routes/careerGoals');
  app.use('/api/v1', careerGoalRoutes);
  console.log('✓ Career goal routes loaded');
} catch (e) {
  console.error('✗ Failed to load career goal routes:', e.message);
}

// Arc routes (arc CRUD + phase progression + context)
try {
  const arcRoutes = require('./routes/arcRoutes');
  app.use('/api/v1', arcRoutes);
  console.log('✓ Arc routes loaded at /api/v1/world/:showId/arc');
} catch (e) {
  console.error('✗ Failed to load arc routes:', e.message);
}

// Outfit sets routes
app.use('/api/v1/outfit-sets', outfitSetsRoutes);

// Scripts routes
app.use('/api/v1/scripts', scriptsRoutes);

// Script Generator routes
app.use('/api/v1/episodes', scriptGeneratorRoutes);
app.use('/api/v1/templates', scriptGeneratorRoutes);

// Lala Script Generation routes
try {
  const lalaScriptRoutes = require('./routes/lalaScripts');
  app.use('/api/v1/episodes', lalaScriptRoutes);
  console.log('✓ Lala Script routes loaded');
} catch (e) {
  console.error('✗ Failed to load lala script routes:', e.message);
}

// Edit Maps / AI Analysis routes
app.use('/api/v1/raw-footage', editMapsRoutes);
app.use('/api/v1/edit-maps', editMapsRoutes);

// Script analysis routes (AI)
app.use('/api/scripts', scriptAnalysisRoutes);

// Script Beat Parser routes (Scene Plan from script)
try {
  const scriptParseRoutes = require('./routes/scriptParse');
  app.use('/api/v1/scripts', scriptParseRoutes);   // POST /api/v1/scripts/parse
  app.use('/api/v1/episodes', scriptParseRoutes);   // POST /api/v1/episodes/:id/parse-script, apply-scene-plan
  console.log('✓ Script parse routes loaded');
} catch (e) {
  console.error('✗ Failed to load script parse routes:', e.message);
}

// Footage upload routes
app.use('/api/footage', footageRoutes);

// Raw clips: the episode's raw video clips, on Assets → Files (rawClipRoutes)
const rawClipRoutes = trackRouteLoad('rawClips', () => require('./routes/rawClipRoutes'));
app.use('/api/v1/episode-clips', rawClipRoutes);

// Character poses: Lala and JustAWoman photos per episode, on Files (episodePoseRoutes)
const episodePoseRoutes = trackRouteLoad('episodePoses', () => require('./routes/episodePoseRoutes'));
app.use('/api/v1/episode-poses', episodePoseRoutes);

// Voice clips: script lines spoken by Evoni, for the teleprompter (scriptVoiceClipRoutes)
const scriptVoiceClipRoutes = trackRouteLoad('scriptVoiceClips', () => require('./routes/scriptVoiceClipRoutes'));
app.use('/api/v1/script-voice-clips', scriptVoiceClipRoutes);

// Voice Studio (B1): line-based dialogue takes, approvals and re-confirmations; off unless VOICE_STUDIO=on.
// Not /api/v1/voice: that is characterVoiceRoutes (Lala's written voice).
const voiceStudioRoutes = trackRouteLoad('voiceStudio', () => require('./routes/voiceStudioRoutes'));
app.use('/api/v1/voice-studio', voiceStudioRoutes);

// Voice from footage (V2): status and Prepare Voice for Lala's clips; admin only, off unless VOICE_FROM_FOOTAGE=on.
// The work itself is done by the footage-only worker (src/workers/voiceFootageWorker.js), never in this process.
const voiceFootageRoutes = trackRouteLoad('voiceFootage', () => require('./routes/voiceFootageRoutes'));
app.use('/api/v1/voice-footage', voiceFootageRoutes);

// Timeline C1: the episode's edit (scene clips, Prime segments, PIP, items, versions); off unless EPISODE_EDIT=on.
// The legacy Timeline Editor's routes and timeline_data are separate and unchanged.
const episodeEditRoutes = trackRouteLoad('episodeEdit', () => require('./routes/episodeEditRoutes'));
app.use('/api/v1/episodes/:episodeId/edit', episodeEditRoutes);

// YouTube thumbnails: an episode's thumbnail from its show's style (Templates)
const youtubeThumbnailRoutes = trackRouteLoad('youtubeThumbnails', () => require('./routes/youtubeThumbnailRoutes'));
app.use('/api/v1/youtube-thumbnails', youtubeThumbnailRoutes);

// Scene linking routes
app.use('/api/scene-links', sceneLinksRoutes);

// Phase 6 routes (Shows)
let showRoutes;
try {
  showRoutes = require('./routes/shows');
  console.log('✓ Shows routes loaded');
} catch (e) {
  console.error('✗ Failed to load Shows routes:', e.message);
  console.error('Stack:', e.stack);
  showRoutes = (req, res) => res.status(500).json({ error: 'Routes not available', details: e.message });
}
app.use('/api/v1/shows', showRoutes);
console.log('✅ Shows routes MOUNTED at /api/v1/shows');

// Game Show routes (phases, layouts, interactive elements)
let gameShowRoutes;
try {
  gameShowRoutes = require('./routes/gameShows');
  console.log('✓ Game Show routes loaded');
} catch (e) {
  console.error('✗ Failed to load Game Show routes:', e.message);
}
if (gameShowRoutes) {
  app.use('/api/v1/episodes', gameShowRoutes);
  app.use('/api/v1/shows', gameShowRoutes);
}

// Thumbnail template routes
try {
  const thumbnailTemplateRoutes = require('./routes/thumbnailTemplates');
  app.use('/api/v1/thumbnail-templates', thumbnailTemplateRoutes);
  console.log('✓ Thumbnail Template routes loaded');
} catch (e) {
  console.error('✗ Failed to load thumbnail template routes:', e.message);
}

// Decision Analytics routes
try {
  const decisionAnalyticsRoutes = require('./routes/decisionAnalytics');
  app.use('/api/decision-analytics', decisionAnalyticsRoutes);
  console.log('✓ Decision Analytics routes loaded');
} catch (e) {
  console.error('✗ Failed to load decision analytics routes:', e.message);
}

// Template Studio routes (new system)
app.use('/api/v1/template-studio', templateStudioRoutes);

// Phase 3A routes (real-time notifications)
app.use('/api/v1/notifications', notificationController);
app.use('/api/v1/activity', activityController);
app.use('/api/v1/presence', presenceController);
app.use('/api/v1/socket', socketController);

// Audit logging routes
app.use('/api/v1/audit-logs', auditLogsRoutes);
console.log('✓ Audit logs routes loaded');

// Decision logging routes
try {
  const decisionsRoutes = require('./routes/decisions');
  app.use('/api/v1/decisions', decisionsRoutes);
  console.log('✓ Decisions routes loaded');
} catch (e) {
  console.error('✗ Failed to load decisions routes:', e.message);
}

// Layer Management routes (Week 4 Day 1)
try {
  const layersRoutes = require('./routes/layers');
  app.use('/api/v1/layers', layersRoutes);
  console.log('✓ Layer Management routes loaded');
} catch (e) {
  console.error('✗ Failed to load layers routes:', e.message);
}

// YouTube Training routes: disabled (P0-0 security containment, 2026-11-06).
// youtubeService passed the request's URL into a shell command (decision
// pack SAFETY-TRIAGE S1), and nothing in the app calls these routes. Every
// /api/youtube request, signed in or not, is answered 410 here, so neither
// routes/youtube.js nor youtubeService is loaded. Both files, the
// AITrainingData model and its rows stay as they are; turning the API back
// on is a revert of this block. YouTube distribution metadata and
// thumbnails are separate routes (worldEvents/distribution, /api/v1/youtube-thumbnails).
app.use('/api/youtube', (req, res) => {
  res.status(410).json({
    error: 'Gone',
    code: 'YOUTUBE_TRAINING_DISABLED',
    message: 'The YouTube training API is disabled.',
  });
});
console.log('✓ YouTube training routes disabled (410)');

// Development seed routes — F-AUTH-1 Step 3 CP10 Item 7: Tier 5 env-gated mount,
// now opt-in: ENABLE_SEED_ROUTES=true and never NODE_ENV=production (see the
// debug-routes block). ADMIN at the mount line as well as inside seed.js.
if (SEED_ROUTES_ENABLED) {
  console.warn('⚠️  Seed routes mounted at /api/v1/seed (ENABLE_SEED_ROUTES=true; ADMIN only)');
  app.use('/api/v1/seed', requireAuth, authorize(['ADMIN']), seedRoutes);
}

// Icon Cue Timeline System routes (Week 4 - Production System)
app.use('/api/v1/episodes', iconCueRoutes);
app.use('/api/v1/episodes', cursorPathRoutes);
app.use('/api/v1/episodes', musicCueRoutes);
app.use('/api/v1/episodes', productionPackageRoutes);
app.use('/api/v1/icon-slots', iconSlotRoutes); // Global icon slot mappings
console.log('✓ Icon Cue Timeline System routes registered');

// StoryTeller Book Editor routes
try {
  const storytellerRoutes = require('./routes/storyteller');
  app.use('/api/v1/storyteller', storytellerRoutes);
  console.log('✓ StoryTeller routes loaded at /api/v1/storyteller');
} catch (e) {
  console.error('✗ Failed to load StoryTeller routes:', e.message);
}

// Character Registry routes
try {
  const characterRegistryRoutes = require('./routes/characterRegistry');
  app.use('/api/v1/character-registry', characterRegistryRoutes);
  console.log('✓ Character Registry routes loaded at /api/v1/character-registry');
} catch (e) {
  console.error('✗ Failed to load Character Registry routes:', e.message);
}

// Character AI Writing Assistant routes
try {
  const characterAIRoutes = require('./routes/characterAI');
  app.use('/api/v1/character-ai', characterAIRoutes);
  console.log('✓ Character AI routes loaded at /api/v1/character-ai');
} catch (e) {
  console.error('✗ Failed to load Character AI routes:', e.message);
}

// Session Briefing routes (creative session start)
try {
  const sessionRoutes = require('./routes/session');
  app.use('/api/v1/session', sessionRoutes);
  console.log('✓ Session routes loaded at /api/v1/session');
} catch (e) {
  console.error('✗ Failed to load Session routes:', e.message);
}

// Memory Bank routes (PNOS Storyteller Memories — Phase 1)
try {
  const memoriesRoutes = require('./routes/memories');
  app.use('/api/v1/memories', memoriesRoutes);
  console.log('✓ Memories routes loaded at /api/v1/memories');
} catch (e) {
  console.error('✗ Failed to load Memories routes:', e.message);
}

// Script Bridge routes (generate episode scripts from book lines)
try {
  const scriptFromBook = require('./routes/generate-script-from-book');
  app.use('/api/v1/memories', scriptFromBook);
  console.log('✓ Script Bridge routes loaded at /api/v1/memories/generate-script-from-book');
} catch (e) {
  console.error('✗ Failed to load Script Bridge routes:', e.message);
}

// Story Evaluation Engine v2 routes (blind generation, evaluation, memory proposals, write-back)
try {
  const storyEvaluationRoutes = require('./routes/storyEvaluationRoutes');
  app.use('/api/v1/memories', storyEvaluationRoutes);
  console.log('✓ Story Evaluation routes loaded at /api/v1/memories');
} catch (e) {
  console.error('✗ Failed to load Story Evaluation routes:', e.message);
}

// Character Follow Profiles (consumer follow engine for all characters)
try {
  const characterFollowRoutes = require('./routes/characterFollowRoutes');
  app.use('/api/v1/character-follows', characterFollowRoutes);
  console.log('✓ Character Follow routes loaded at /api/v1/character-follows');
} catch (e) {
  console.error('✗ Failed to load Character Follow routes:', e.message);
}

// Arc Tracking routes (wound clock, stakes, visibility, scene eligibility)
try {
  const arcTrackingRoutes = require('./routes/arcTrackingRoutes');
  app.use('/api/v1', arcTrackingRoutes);
  console.log('✓ Arc Tracking routes loaded at /api/v1/arc-tracking');
} catch (e) {
  console.error('✗ Failed to load Arc Tracking routes:', e.message);
}

// Character Spark routes (3-field fast entry + Claude Opus pre-fill)
try {
  const characterSparkRoute = require('./routes/characterSparkRoute');
  app.use('/api/v1/character-registry', characterSparkRoute);
  console.log('✓ Character Spark routes loaded at /api/v1/character-registry/sparks');
} catch (e) {
  console.error('✗ Failed to load Character Spark routes:', e.message);
}

// Scene Intelligence Engine routes (propose, adjust, accept, dismiss, arc-stage)
try {
  const sceneProposeRoute = require('./routes/sceneProposeRoute');
  app.use('/api/v1/memories', sceneProposeRoute);
  console.log('✓ Scene Propose routes loaded at /api/v1/memories');
} catch (e) {
  console.error('✗ Failed to load Scene Propose routes:', e.message);
}

// Character Growth Engine routes (evolve characters post-scene)
try {
  const characterGrowthRoute = require('./routes/characterGrowthRoute');
  app.use('/api/v1/memories', characterGrowthRoute);
  console.log('✓ Character Growth routes loaded at /api/v1/memories');
} catch (e) {
  console.error('✗ Failed to load Character Growth routes:', e.message);
}

// Episode Orchestration — 9-beat director-level plan generator
try {
  const episodeOrchestrationRoute = require('./routes/episodeOrchestrationRoute');
  app.use('/api/v1/memories', episodeOrchestrationRoute);
  console.log('✓ Episode Orchestration route loaded at /api/v1/memories/generate-episode-orchestration');
} catch (e) {
  console.error('✗ Failed to load Episode Orchestration route:', e.message);
}

// Event Generator — bulk-generate 24 world events via Claude
try {
  const eventGeneratorRoute = require('./routes/eventGeneratorRoute');
  app.use('/api/v1/memories', eventGeneratorRoute);
  console.log('✓ Event Generator route loaded at /api/v1/memories/generate-events');
} catch (e) {
  console.error('✗ Failed to load Event Generator route:', e.message);
}

// Hair Library — asset library for Lala's hair styles
try {
  const hairLibraryRoutes = require('./routes/hairLibraryRoutes');
  app.use('/api/v1/hair-library', hairLibraryRoutes);
  console.log('✓ Hair Library routes loaded at /api/v1/hair-library');
} catch (e) {
  console.error('✗ Failed to load Hair Library routes:', e.message);
}

// Makeup Library — asset library for Lala's makeup looks
try {
  const makeupLibraryRoutes = require('./routes/makeupLibraryRoutes');
  app.use('/api/v1/makeup-library', makeupLibraryRoutes);
  console.log('✓ Makeup Library routes loaded at /api/v1/makeup-library');
} catch (e) {
  console.error('✗ Failed to load Makeup Library routes:', e.message);
}

// Stories — Persistence + Social Import + Novel Assembler
try {
  const storiesRoutes = require('./routes/stories');
  app.use('/api/v1/stories', storiesRoutes);
  console.log('✓ Stories routes loaded at /api/v1/stories');
} catch (e) {
  console.error('✗ Failed to load Stories routes:', e.message);
}

// Universe routes (PNOS world-building layer)
try {
  const universeRoutes = require('./routes/universe');
  app.use('/api/v1/universe', universeRoutes);
  console.log('✓ Universe routes loaded at /api/v1/universe');
} catch (e) {
  console.error('✗ Failed to load Universe routes:', e.message);
}

// Continuity Engine routes
try {
  const continuityEngineRoutes = require('./routes/continuityEngine');
  app.use('/api/v1/continuity', continuityEngineRoutes);
  console.log('✓ Continuity Engine routes loaded at /api/v1/continuity');
} catch (e) {
  console.error('✗ Failed to load Continuity Engine routes:', e.message);
}

// Character Relationship Map routes
try {
  const relationshipRoutes = require('./routes/relationships');
  app.use('/api/v1/relationships', relationshipRoutes);
  console.log('✓ Relationship Map routes loaded at /api/v1/relationships');
} catch (e) {
  console.error('✗ Failed to load Relationship Map routes:', e.message);
}

// Family: named families and family ties (Evoni, 2026-10-23)
try {
  const familyRoutes = require('./routes/families');
  app.use('/api/v1/families', familyRoutes);
  console.log('✓ Family routes loaded at /api/v1/families');
} catch (e) {
  console.error('✗ Failed to load Family routes:', e.message);
}

// One person page: what the character page's tabs add about them, in one read (Evoni, 2026-10-23)
try {
  const personRoutes = require('./routes/person');
  app.use('/api/v1/person', personRoutes);
  console.log('✓ Person routes loaded at /api/v1/person');
} catch (e) {
  console.error('✗ Failed to load Person routes:', e.message);
}

// Character Generator routes (batch seed → generate → commit)
try {
  const characterGeneratorRoutes = require('./routes/characterGenerator');
  app.use('/api/v1/character-generator', characterGeneratorRoutes);
  console.log('✓ Character Generator routes loaded at /api/v1/character-generator');
} catch (e) {
  console.error('✗ Failed to load Character Generator routes:', e.message);
}

// The Character Therapy routes (/api/v1/therapy) are retired (Evoni,
// 2026-10-18: "we can retire/delete the therapy room"); the Talk tab
// (services/characterTalk) replaces them. The past therapy profiles
// (CharacterTherapyProfile) are kept and still read.

// Lala Scene Detection routes
try {
  const lalaSceneRoutes = require('./routes/lala-scene-detection');
  app.use('/api/v1/lala-scenes', lalaSceneRoutes);
  console.log('✓ Lala Scene Detection routes loaded at /api/v1/lala-scenes');
} catch (e) {
  console.error('✗ Failed to load Lala Scene Detection routes:', e.message);
}

// Manuscript Export routes (DOCX + PDF)
try {
  const manuscriptExportRoutes = require('./routes/manuscript-export');
  app.use('/api/v1/export', manuscriptExportRoutes);
  console.log('✓ Manuscript Export routes loaded at /api/v1/export');
} catch (e) {
  console.error('✗ Failed to load Manuscript Export routes:', e.message);
}

// Export Queue Monitor (Bull Board dashboard + stats API)
let queueMonitorRoutes;
try {
  queueMonitorRoutes = require('./routes/queue-monitor');
  // F-AUTH-1 Step 3 CP10 Item 8 (Tier 2 at MOUNT LINE per V6 admin-prefix):
  // Bull Board sub-router bypasses Express-route-level auth; auth applied at
  // mount line covers entire /admin/queues namespace including UI dashboard.
  app.use('/admin/queues', requireAuth, authorize(['ADMIN']), queueMonitorRoutes);
  console.log('✓ Queue Monitor routes loaded at /admin/queues');
} catch (e) {
  console.error('✗ Failed to load Queue Monitor routes:', e.message);
}

// LalaVerse Press — Publisher Dashboard routes
try {
  const pressRoutes = require('./routes/press');
  app.use('/api/v1/press', pressRoutes);
  console.log('✓ LalaVerse Press routes loaded at /api/v1/press');
} catch (e) {
  console.error('✗ Failed to load LalaVerse Press routes:', e.message);
}

// LalaVerse Wardrobe Brand routes
try {
  const wardrobeBrandRoutes = require('./routes/wardrobeBrands');
  app.use('/api/v1/wardrobe-brands', wardrobeBrandRoutes);
  console.log('✓ Wardrobe Brand routes loaded at /api/v1/wardrobe-brands');
} catch (e) {
  console.error('✗ Failed to load Wardrobe Brand routes:', e.message);
}

// Brands on The Pulse (Evoni, 2026-10-18; services/brandPulse)
try { app.use('/api/v1/brand-pulse', require('./routes/brandPulseRoutes')); console.log('✓ Brand Pulse routes loaded at /api/v1/brand-pulse'); } catch (e) { console.error('✗ Failed to load Brand Pulse routes:', e.message); }
// Brand and company profiles (Evoni, 2026-10-18; services/brandProfile)
try { app.use('/api/v1/companies', require('./routes/companyRoutes')); console.log('✓ Company routes loaded at /api/v1/companies'); } catch (e) { console.error('✗ Failed to load Company routes:', e.message); }

// The Consciousness Layer routes (/api/v1/consciousness) were retired
// 2026-10-18 (Evoni: "retire the two you suggested"): no page called them,
// and /save wrote straight into a character's writer_notes. What they saved
// (writer_notes.consciousness) stays and is still read.

// Story Health Dashboard + Cross-System Search + Version History + Therapy Suggestions
try {
  const storyHealthRoutes = require('./routes/storyHealth');
  app.use('/api/v1/story-health', storyHealthRoutes);
  console.log('✓ Story Health routes loaded at /api/v1/story-health');
} catch (e) {
  console.error('✗ Failed to load Story Health routes:', e.message);
}

// Onboarding wizard routes
try {
  const onboardingRoutes = require('./routes/onboarding');
  app.use('/api/v1/onboarding', onboardingRoutes);
  console.log('✓ Onboarding routes loaded at /api/v1/onboarding');
} catch (e) {
  console.error('✗ Failed to load Onboarding routes:', e.message);
}

// Upgrade routes (session briefs, post-gen reviews, writing rhythm, multi-product, tech knowledge)
try {
  const upgradeRoutes = require('./routes/upgradeRoutes');
  app.use('/api/v1', upgradeRoutes);
  console.log('✓ Upgrade routes loaded at /api/v1');
} catch (e) {
  console.error('✗ Failed to load Upgrade routes:', e.message);
}

// Franchise Brain routes (knowledge management, ingestion, guard)
try {
  const franchiseBrainRoutes = require('./routes/franchiseBrainRoutes');
  app.use('/api/v1', franchiseBrainRoutes);
  console.log('✓ Franchise Brain routes loaded at /api/v1');
} catch (e) {
  console.error('✗ Failed to load Franchise Brain routes:', e.message);
}

// Brain Update: a source page's reviewed sync into the Brain (docs/BRAIN_OWNERSHIP.md)
try {
  const brainSyncRoutes = require('./routes/brainSyncRoutes');
  app.use('/api/v1', brainSyncRoutes);
  console.log('✓ Brain sync routes loaded at /api/v1');
} catch (e) {
  console.error('✗ Failed to load Brain sync routes:', e.message);
}

// PDF ingestion route (multer + pdf-parse → Claude extraction)
try {
  const pdfIngestRoute = require('./routes/pdfIngestRoute');
  app.use('/api/v1/franchise-brain', pdfIngestRoute);
  console.log('✓ PDF Ingest route loaded at /api/v1/franchise-brain');
} catch (e) {
  console.error('✗ Failed to load PDF Ingest route:', e.message);
}

// Novel Intelligence Engine (voice rules, manuscript cascade, brain dedup)
try {
  const novelIntelligenceRoutes = require('./routes/novelIntelligenceRoutes');
  app.use('/api/v1/novel', novelIntelligenceRoutes);
  console.log('✓ Novel Intelligence routes loaded at /api/v1/novel');
} catch (e) {
  console.error('✗ Failed to load Novel Intelligence routes:', e.message);
}

// The Feed — Social Media Creator Profile Generator (Bulk)
try {
  const socialBulkRoutes = require('./routes/socialProfileBulkRoutes');
  app.use('/api/v1/social-profiles/bulk', socialBulkRoutes);
  console.log('✓ Social Profile Bulk routes loaded at /api/v1/social-profiles/bulk');
} catch (e) {
  console.error('✗ Failed to load Social Profile Bulk routes:', e.message);
}

// The Feed — Social Media Creator Profile Generator
try {
  const socialProfileRoutes = require('./routes/socialProfileRoutes');
  app.use('/api/v1/social-profiles', socialProfileRoutes);
  console.log('✓ Social Profile routes loaded at /api/v1/social-profiles');
} catch (e) {
  console.error('✗ Failed to load Social Profile routes:', e.message);
}

// Entanglement Layer — character ↔ influencer ripple propagation
try {
  const entanglementRoutes = require('./routes/entanglementRoutes');
  app.use('/api/v1/entanglements', entanglementRoutes);
  console.log('✓ Entanglement routes loaded at /api/v1/entanglements');
} catch (e) {
  console.error('✗ Failed to load Entanglement routes:', e.message);
}

// Character Depth Engine — 10-dimension depth profile
try {
  const characterDepthRoutes = require('./routes/characterDepthRoutes');
  app.use('/api/v1/character-depth', characterDepthRoutes);
  console.log('✓ Character Depth routes loaded at /api/v1/character-depth');
} catch (e) {
  console.error('✗ Failed to load Character Depth routes:', e.message);
}

// Character Generation v2 — full interior architecture from spark
try {
  const characterGenerationRoutes = require('./routes/characterGenerationRoutes');
  app.use('/api/v1/character-generation', characterGenerationRoutes);
  console.log('✓ Character Generation routes loaded at /api/v1/character-generation');
} catch (e) {
  console.error('✗ Failed to load Character Generation routes:', e.message);
}

// Tier Features — Continuity, Arcs, Timeline, Locations, Snapshots, Pipeline, Threads
try {
  const tierFeaturesRoutes = require('./routes/tierFeatures');
  app.use('/api/v1/tier', tierFeaturesRoutes);
  console.log('✓ Tier feature routes loaded at /api/v1/tier');
} catch (e) {
  console.error('✗ Failed to load Tier feature routes:', e.message);
}

// Amber Session Awareness routes (greeting, voice, status)
try {
  const amberSessionRoutes = require('./routes/amberSessionRoutes');
  app.use('/api/v1/amber', amberSessionRoutes);
  console.log('✓ Amber Session routes loaded at /api/v1/amber');
} catch (e) {
  console.error('✗ Failed to load Amber Session routes:', e.message);
}

// Amber Diagnostic Engine routes (scan, findings, execute, queue)
try {
  const amberDiagnosticRoutes = require('./routes/amberDiagnosticRoutes');
  app.use('/api/v1/amber/diagnostic', amberDiagnosticRoutes);
  console.log('✓ Amber Diagnostic routes loaded at /api/v1/amber/diagnostic');
} catch (e) {
  console.error('✗ Failed to load Amber Diagnostic routes:', e.message);
}

// ============================================================================
// FEED NERVOUS SYSTEM ROUTES
// ============================================================================

// Story Calendar — temporal spine
try {
  const calendarRoutes = require('./routes/calendarRoutes');
  app.use('/api/v1/calendar', calendarRoutes);
  console.log('✓ Calendar routes loaded at /api/v1/calendar');
} catch (e) {
  console.error('✗ Failed to load Calendar routes:', e.message);
}

// Mirror Field — JustAWoman's externalized interior
try {
  const mirrorFieldRoutes = require('./routes/mirrorFieldRoutes');
  app.use('/api/v1/social-profiles', mirrorFieldRoutes);
  console.log('✓ Mirror Field routes loaded at /api/v1/social-profiles');
} catch (e) {
  console.error('✗ Failed to load Mirror Field routes:', e.message);
}

// Want Field — desire layer on entanglements
try {
  const wantFieldRoutes = require('./routes/wantFieldRoutes');
  app.use('/api/v1/character-entanglements', wantFieldRoutes);
  console.log('✓ Want Field routes loaded at /api/v1/character-entanglements');
} catch (e) {
  console.error('✗ Failed to load Want Field routes:', e.message);
}

// Underground — visibility tier management for social profiles
try {
  const undergroundRoutes = require('./routes/undergroundRoutes');
  app.use('/api/v1/social-profiles', undergroundRoutes);
  console.log('✓ Underground routes loaded at /api/v1/social-profiles');
} catch (e) {
  console.error('✗ Failed to load Underground routes:', e.message);
}

// Feed Relationship Map — influencer-to-influencer
try {
  const feedRelationshipRoutes = require('./routes/feedRelationshipRoutes');
  app.use('/api/v1/feed-relationships', feedRelationshipRoutes);
  console.log('✓ Feed Relationship routes loaded at /api/v1/feed-relationships');
} catch (e) {
  console.error('✗ Failed to load Feed Relationship routes:', e.message);
}

// Character Crossings — interior → public transition
try {
  const characterCrossingRoutes = require('./routes/characterCrossingRoutes');
  app.use('/api/v1/character-crossings', characterCrossingRoutes);
  console.log('✓ Character Crossing routes loaded at /api/v1/character-crossings');
} catch (e) {
  console.error('✗ Failed to load Character Crossing routes:', e.message);
}

// Author Notes — polymorphic creative decision layer
try {
  const authorNoteRoutes = require('./routes/authorNoteRoutes');
  app.use('/api/v1/author-notes', authorNoteRoutes);
  console.log('✓ Author Note routes loaded at /api/v1/author-notes');
} catch (e) {
  console.error('✗ Failed to load Author Note routes:', e.message);
}

// Page Content — editable world-building page data (JSONB)
try {
  const pageContentRoutes = require('./routes/pageContent');
  app.use('/api/v1/page-content', pageContentRoutes);
  console.log('✓ Page Content routes loaded at /api/v1/page-content');
} catch (e) {
  console.error('✗ Failed to load Page Content routes:', e.message);
}

// Texture Layer — automated story texture generators (inner thought, conflict, body, post, bleed)
try {
  const textureLayerRoutes = require('./routes/textureLayerRoutes');
  app.use('/api/v1/texture-layer', textureLayerRoutes);
  console.log('✓ Texture Layer routes loaded at /api/v1/texture-layer');
} catch (e) {
  console.error('✗ Failed to load Texture Layer routes:', e.message);
}

// World Temperature — tension aggregation across universe scope
try {
  const worldTemperatureRoutes = require('./routes/worldTemperatureRoutes');
  app.use('/api/v1/world-temperature', worldTemperatureRoutes);
  console.log('✓ World Temperature loaded at /api/v1/world-temperature');
} catch (e) {
  console.error('✗ Failed to load World Temperature routes:', e.message);
}

// Luxury Filter — rule-based + semantic luxury compliance validation
try {
  const luxuryFilterRoutes = require('./routes/luxuryFilterRoutes');
  app.use('/api/v1/luxury-filter', luxuryFilterRoutes);
  console.log('✓ Luxury Filter loaded at /api/v1/luxury-filter');
} catch (e) {
  console.error('✗ Failed to load Luxury Filter routes:', e.message);
}

// Episode Brief + Scene Planner
try {
  const episodeBriefRoutes = require('./routes/episodeBriefRoutes');
  app.use('/api/v1/episode-brief', episodeBriefRoutes);
  console.log('✓ Episode Brief loaded at /api/v1/episode-brief');
} catch (e) {
  console.error('✗ Failed to load Episode Brief routes:', e.message);
}

// Episode To-Do Lists
try {
  const todoListRoutes = require('./routes/todoListRoutes');
  app.use('/api/v1', todoListRoutes);
  console.log('✓ Todo List loaded at /api/v1/episodes/:episodeId/todo');
} catch (e) {
  console.error('✗ Failed to load Todo List routes:', e.message);
}

// My Little List ♡: Lala's own list on her phone (Evoni, 2026-10-26)
try {
  const myLittleListRoutes = require('./routes/myLittleListRoutes');
  app.use('/api/v1', myLittleListRoutes);
  console.log('✓ My Little List loaded at /api/v1/episodes/:episodeId/my-little-list');
} catch (e) {
  console.error('✗ Failed to load My Little List routes:', e.message);
}

// Scene Sets — generative scene pipeline (RunwayML)
try {
  const sceneSetRoutes = require('./routes/sceneSetRoutes');
  app.use('/api/v1/scene-sets', sceneSetRoutes);
  console.log('✓ Scene Sets loaded at /api/v1/scene-sets');
} catch (e) {
  console.error('✗ Failed to load Scene Sets routes:', e.message);
}

// Properties — multi-room HOME_BASE management
try {
  const propertyRoutes = require('./routes/propertyRoutes');
  app.use('/api/v1/properties', propertyRoutes);
  console.log('✓ Properties loaded at /api/v1/properties');
} catch (e) {
  console.error('✗ Failed to load Property routes:', e.message);
}

try {
  const opportunityRoutes = require('./routes/opportunityRoutes');
  app.use('/api/v1', opportunityRoutes);
  console.log('✓ Opportunities loaded at /api/v1/opportunities');
} catch (e) {
  console.error('✗ Failed to load Opportunity routes:', e.message);
}

// Episode Script Writer — AI writes full scripts from beats + feed moments + financial pressure
try {
  const episodeScriptWriterRoutes = require('./routes/episodeScriptWriterRoutes');
  app.use('/api/v1/episode-scripts', episodeScriptWriterRoutes);
  console.log('✓ Episode Script Writer loaded at /api/v1/episode-scripts');
} catch (e) {
  console.error('✗ Failed to load Episode Script Writer routes:', e.message);
}

// Wardrobe Event Integration — filter outfits by dress code + affordability
try {
  const wardrobeEventRoutes = require('./routes/wardrobeEventRoutes');
  app.use('/api/v1/wardrobe-events', wardrobeEventRoutes);
  console.log('✓ Wardrobe Events loaded at /api/v1/wardrobe-events');
} catch (e) {
  console.error('✗ Failed to load Wardrobe Event routes:', e.message);
}

// Scene Studio ↔ Episode connection — venue images with editable angles
try {
  const sceneStudioEpisodeRoutes = require('./routes/sceneStudioEpisodeRoutes');
  app.use('/api/v1/scene-studio-episodes', sceneStudioEpisodeRoutes);
  console.log('✓ Scene Studio Episodes loaded at /api/v1/scene-studio-episodes');
} catch (e) {
  console.error('✗ Failed to load Scene Studio Episode routes:', e.message);
}

// Fix what can be fixed — Facts & checks across the cast (services/castFixAll)
try {
  const castFixAllRoutes = require('./routes/castFixAllRoutes');
  app.use('/api/v1/cast/consistency', castFixAllRoutes);
  console.log('✓ Cast fix-all loaded at /api/v1/cast/consistency');
} catch (e) {
  console.error('✗ Failed to load Cast fix-all routes:', e.message);
}

// The cast — review of the old system's characters (Keep, Match, Archived)
try {
  const castRoutes = require('./routes/castRoutes');
  app.use('/api/v1/cast', castRoutes);
  console.log('✓ Cast loaded at /api/v1/cast');
} catch (e) {
  console.error('✗ Failed to load Cast routes:', e.message);
}

// Visual Memory: the shared picture library (services/mediaLibrary)
try { app.use('/api/v1/media', require('./routes/mediaRoutes')); console.log('✓ Media library loaded at /api/v1/media'); } catch (e) { console.error('✗ Failed to load Media library routes:', e.message); }
// A character's camera roll: the official headshot and moments from their life (Evoni, 2026-10-19; services/cameraRoll)
try { app.use('/api/v1/camera-roll', require('./routes/cameraRollRoutes')); console.log('✓ Camera roll loaded at /api/v1/camera-roll'); } catch (e) { console.error('✗ Failed to load Camera roll routes:', e.message); }
// Visual Memory phase 2: a post's pictures and formats (services/postMedia)
try { app.use('/api/v1/post-media', require('./routes/postMediaRoutes')); console.log('✓ Post media loaded at /api/v1/post-media'); } catch (e) { console.error('✗ Failed to load Post media routes:', e.message); }
// Deliverables that check themselves (Evoni, 2026-10-19; services/deliverableProgress)
try { app.use('/api/v1/deliverable-progress', require('./routes/deliverableProgressRoutes')); console.log('✓ Deliverable progress loaded at /api/v1/deliverable-progress'); } catch (e) { console.error('✗ Failed to load Deliverable progress routes:', e.message); }

// The daily update — since yesterday, waiting for Evoni, the next three days, AI spend
try {
  const dailyUpdateRoutes = require('./routes/dailyUpdateRoutes');
  app.use('/api/v1/daily-update', dailyUpdateRoutes);
  console.log('✓ Daily update loaded at /api/v1/daily-update');
} catch (e) {
  console.error('✗ Failed to load Daily update routes:', e.message);
}

// Trust per character (services/pulseTrust)
try { app.use('/api/v1/pulse-trust', require('./routes/pulseTrustRoutes')); console.log('✓ Pulse trust loaded at /api/v1/pulse-trust'); } catch (e) { console.error('✗ Failed to load Pulse trust routes:', e.message); }

// The book follows the show — episode → short story → chapter (docs/CANON.md)
try {
  const bookFromShowRoutes = require('./routes/bookFromShowRoutes');
  app.use('/api/v1/book-from-show', bookFromShowRoutes);
  console.log('✓ Book from the show loaded at /api/v1/book-from-show');
} catch (e) {
  console.error('✗ Failed to load Book from the show routes:', e.message);
}

// Feed Posts — timeline activity after episodes
try {
  const feedPostRoutes = require('./routes/feedPostRoutes');
  app.use('/api/v1/feed-posts', feedPostRoutes);
  console.log('✓ Feed Posts loaded at /api/v1/feed-posts');
} catch (e) {
  console.error('✗ Failed to load Feed Post routes:', e.message);
}

// UI Overlays — show-level UI overlay assets
try {
  const uiOverlayRoutes = require('./routes/uiOverlayRoutes');
  app.use('/api/v1/ui-overlays', uiOverlayRoutes);
  console.log('✓ UI Overlays loaded at /api/v1/ui-overlays');
  // Phone AI — scoped to a show, mounted so :showId is captured in mergeParams
  const phoneAIRoutes = require('./routes/phoneAIRoutes');
  app.use('/api/v1/ui-overlays/:showId/ai', phoneAIRoutes);
  console.log('✓ Phone AI loaded at /api/v1/ui-overlays/:showId/ai');
  // Phone playthrough — reader-facing runtime. Episode-scoped, authenticated.
  const phonePlaythroughRoutes = require('./routes/phonePlaythroughRoutes');
  app.use('/api/v1/episodes/:episodeId/phone-state', phonePlaythroughRoutes);
  console.log('✓ Phone playthrough loaded at /api/v1/episodes/:episodeId/phone-state');
  // Phone missions — show-scoped, optionally per-episode. Read-only observers in v1.
  const phoneMissionRoutes = require('./routes/phoneMissionRoutes');
  app.use('/api/v1/ui-overlays/:showId/missions', phoneMissionRoutes);
  console.log('✓ Phone missions loaded at /api/v1/ui-overlays/:showId/missions');
} catch (e) {
  console.error('✗ Failed to load UI Overlay routes:', e.message);
}

// Feed-to-Event Pipeline — connects feed → opportunities → events
try {
  const feedPipelineRoutes = require('./routes/feedPipelineRoutes');
  app.use('/api/v1/feed-pipeline', feedPipelineRoutes);
  console.log('✓ Feed Pipeline loaded at /api/v1/feed-pipeline');
} catch (e) {
  console.error('✗ Failed to load Feed Pipeline routes:', e.message);
}

try {
  const feedEnhancedRoutes = require('./routes/feedEnhancedRoutes');
  app.use('/api/v1/feed-enhanced', feedEnhancedRoutes);
  console.log('✓ Feed Enhanced loaded at /api/v1/feed-enhanced');
} catch (e) {
  console.error('✗ Failed to load Feed Enhanced routes:', e.message);
}

// API info endpoint
app.get('/api/v1', (req, res) => {
  res.json({
    name: 'Episode Metadata API',
    version: process.env.API_VERSION || 'v1',
    status: isDbConnected ? 'operational' : 'degraded',
    environment: process.env.NODE_ENV || 'development',
    opensearch: isOpenSearchReady ? 'ready' : 'initializing',
    endpoints: {
      episodes: '/api/v1/episodes',
      'youtube-thumbnails': '/api/v1/youtube-thumbnails',
      metadata: '/api/v1/metadata',
      'processing-queue': '/api/v1/processing-queue',
      files: '/api/v1/files',
      search: '/api/v1/search',
      jobs: '/api/v1/jobs',
      assets: '/api/v1/assets',
      compositions: '/api/v1/compositions',
      templates: '/api/v1/templates',
      notifications: '/api/v1/notifications',
      activity: '/api/v1/activity',
      presence: '/api/v1/presence',
      socket: '/api/v1/socket',
      health: '/health',
      'queue-monitor': '/admin/queues',
    },
  });
});

// ============================================================================
// STATIC FRONTEND SERVING (Production/Development)
// ============================================================================
const path = require('path');
const fs = require('fs');

const frontendDistPath = path.join(__dirname, '../frontend/dist');
const indexHtmlPath = path.join(frontendDistPath, 'index.html');

console.log('🔍 Frontend serving check:');
console.log('  - Looking for dist at:', frontendDistPath);
console.log('  - Dist exists:', fs.existsSync(frontendDistPath));
console.log('  - Index.html exists:', fs.existsSync(indexHtmlPath));

// Serve static files from frontend/dist if it exists
if (fs.existsSync(frontendDistPath) && fs.existsSync(indexHtmlPath)) {

  // Serve uploaded files (portraits, etc.)
  const uploadsPath = path.join(__dirname, '..', 'uploads');
  if (!fs.existsSync(uploadsPath)) fs.mkdirSync(uploadsPath, { recursive: true });
  app.use('/uploads', express.static(uploadsPath, { maxAge: '7d' }));

  console.log('✓ Serving frontend from:', frontendDistPath);
  console.log('✓ Dist contents:', fs.readdirSync(frontendDistPath));

  const assetsPath = path.join(frontendDistPath, 'assets');
  if (fs.existsSync(assetsPath)) {
    console.log('✓ Assets found:', fs.readdirSync(assetsPath).slice(0, 5));
  } else {
    console.warn('⚠️ No assets directory found in dist');
  }

  // Explicitly serve /assets folder FIRST with correct MIME types
  app.use(
    '/assets',
    express.static(path.join(frontendDistPath, 'assets'), {
      maxAge: 0,
      etag: true,
      lastModified: true,
      fallthrough: false, // Don't continue if assets route is matched
      setHeaders: (res, filePath) => {
        console.log('📦 Serving asset file:', filePath);

        // Set correct MIME types
        if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
          res.set('Content-Type', 'application/javascript; charset=utf-8');
        } else if (filePath.endsWith('.css')) {
          res.set('Content-Type', 'text/css; charset=utf-8');
        } else if (filePath.endsWith('.json')) {
          res.set('Content-Type', 'application/json; charset=utf-8');
        } else if (filePath.endsWith('.svg')) {
          res.set('Content-Type', 'image/svg+xml');
        } else if (filePath.endsWith('.png')) {
          res.set('Content-Type', 'image/png');
        } else if (filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) {
          res.set('Content-Type', 'image/jpeg');
        } else if (filePath.endsWith('.woff') || filePath.endsWith('.woff2')) {
          res.set('Content-Type', 'font/woff2');
        }

        res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.set('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  // Serve other static files from root dist (like index.html)
  app.use(
    express.static(frontendDistPath, {
      maxAge: 0,
      etag: true,
      lastModified: true,
      index: false,
      fallthrough: true,
      setHeaders: (res, filePath) => {
        console.log('📦 Serving static file:', filePath);

        if (filePath.endsWith('.html')) {
          res.set('Content-Type', 'text/html; charset=utf-8');
        }

        res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.set('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  // Handle React Router - serve index.html for all non-API/file routes (MUST be last)
  // Express 5 requires named wildcard syntax instead of bare '*'
  app.get('/{*splat}', (req, res, next) => {
    try {
      console.log(`📄 Catch-all route: ${req.path}`);

      // Skip API routes
      if (
        req.path.startsWith('/api/') ||
        req.path === '/health' ||
        req.path === '/ping' ||
        req.path === '/debug'
      ) {
        console.log('  → Skipping (API route)');
        return next();
      }

      // CRITICAL: Skip requests for static assets folder
      if (req.path.startsWith('/assets/')) {
        console.log('  → Skipping (assets folder)');
        return next();
      }

      // If file has extension and doesn't exist, 404 instead of serving index.html
      if (path.extname(req.path)) {
        console.log('  → Skipping (has extension)');
        return next();
      }

      // Serve index.html for SPA routes
      const indexPath = path.join(frontendDistPath, 'index.html');
      console.log(`  → Serving index.html from: ${indexPath}`);

      if (fs.existsSync(indexPath)) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexPath);
      } else {
        console.log('  ⚠️ index.html not found!');
        next();
      }
    } catch (error) {
      console.error('❌ Error in catch-all route:', error);
      next(error);
    }
  });
} else {
  console.log('⚠ Frontend dist not found or index.html missing!');
  console.log('  - frontendDistPath:', frontendDistPath);
  console.log('  - indexHtmlPath:', indexHtmlPath);
  console.log('  - Dist exists:', fs.existsSync(frontendDistPath));
  console.log('  - Index exists:', fs.existsSync(indexHtmlPath));
  if (fs.existsSync(frontendDistPath)) {
    console.log('  - Dist contents:', fs.readdirSync(frontendDistPath));
  }
  console.log('  -> Frontend will NOT be served, API-only mode');
}

// ============================================================================
// ERROR HANDLING
// ============================================================================
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');

// 404 handler for undefined routes
app.use(notFoundHandler);

// Global error handler (must be last)
app.use(errorHandler);

// Export app for use in server.js or testing
module.exports = app;
module.exports.corsOptions = corsOptions;
