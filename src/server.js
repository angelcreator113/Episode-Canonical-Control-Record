/**
 * HTTP Server Startup
 * Starts the Express app on the configured port
 * This file is separate from app.js so app.js can be used for testing
 */

require('dotenv').config();

// PRE-START CHECK. This must stay above the requires below: requiring ./app
// authenticates to the database inside an import-time IIFE (src/app.js:55-59),
// may synchronize schemas (:70-87), and starts four pulse schedulers
// (:784-790), while ./models builds Sequelize and ./queues/videoQueue
// constructs Bull. A check after any of those would be too late, which is why
// it is not inside startServer().
//
// It does nothing unless the managed development selector is on the command
// line, which only ecosystem.dev.config.js passes: ordinary local development,
// the test run and production are unaffected. config/deploymentIdentity.js and
// the resolver it uses require fs and path only -- no client, no queue.
const { checkStartup, EXIT_CONFIG } = require('./config/deploymentIdentity');
// No role is passed: DB_USER is not authoritative on its own, because
// config/sequelize.js:140-144 prefers a held login and falls back to
// DB_USERNAME. The check derives the effective role from the same sources the
// ORM uses.
const startupCheck = checkStartup({ processRole: 'api' });
if (startupCheck.action === 'refuse') {
  console.error(`[startup] ${startupCheck.message}`);
  // 78 is EX_CONFIG, the code workerStartup.js already uses for a refusal and
  // the one ecosystem.dev.config.js lists in stop_exit_codes, so pm2 stops the
  // process instead of restarting it. The exit code alone does not stop a
  // restart loop: that comes from stop_exit_codes being set for this app.
  process.exit(EXIT_CONFIG);
}

const http = require('http');
const app = require('./app');
const { corsOptions } = require('./app');
const db = require('./models');
const sequelize = db.sequelize;
const { initializeSocket, closeSockets } = require('./sockets');
const { testRedisConnection, closeRedis, redisConsumersEnabled } = require('./config/redis');
const { closeQueue, isQueueEnabled } = require('./queues/videoQueue');

// Startup banner wording. Three Redis states, and an export-queue line taken
// from the queue's own configuration: an enabled queue with a reachable Redis
// is NOT called ready, because nothing here establishes readiness.
const REDIS_BANNER = {
  'not probed': 'not probed (no consumer enabled)',
  connected: 'connected',
  unavailable: '⚠️  unavailable',
};
function exportQueueBanner(redisStatus) {
  if (!isQueueEnabled()) return 'disabled by configuration';
  if (redisStatus === 'connected') return 'enabled; Redis reachable';
  if (redisStatus === 'unavailable') return '⚠️  enabled, but Redis is unavailable';
  return '⚠️  enabled, but Redis was not probed';
}

// Default to 3000 to match .env.example and production nginx config
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

let server;
let isShuttingDown = false;

/**
 * Graceful Shutdown Handler
 * Ensures all connections are closed properly
 */
async function gracefulShutdown(signal) {
  if (isShuttingDown) {
    console.log('⏳ Shutdown already in progress...');
    return;
  }

  isShuttingDown = true;
  console.log(`\n📢 ${signal} received: starting graceful shutdown...`);

  // Stop accepting new requests
  if (server) {
    // Force shutdown after timeout. Armed BEFORE the first potentially blocking
    // await, so the guard exists even if a closure operation never settles.
    const forceExitTimer = setTimeout(() => {
      console.error('⏰ Shutdown timeout - forcing exit');
      process.exit(1);
    }, 10000); // 10 second timeout

    // The existing cleanup sequence, unchanged in content and order. Extracted
    // so that exactly one of the two HTTP-closure owners below runs it.
    const finishShutdown = async () => {
      try {
        // Close export queue
        console.log('🔌 Closing export queue...');
        await closeQueue();
        console.log('✓ Export queue closed');

        // Close Redis connection
        console.log('🔌 Closing Redis connection...');
        await closeRedis();
        console.log('✓ Redis connection closed');

        // Close database connections
        console.log('🔌 Closing database connections...');
        if (sequelize && typeof sequelize.close === 'function') {
          await sequelize.close();
        }
        console.log('✓ Database connections closed');

        console.log('👋 Graceful shutdown complete');
        clearTimeout(forceExitTimer);
        process.exit(0);
      } catch (error) {
        console.error('❌ Error during shutdown:', error);
        clearTimeout(forceExitTimer);
        process.exit(1);
      }
    };

    // Socket.IO's own closure reaches established connections, incomplete
    // handshakes, Engine.IO clients and the WebSocket server, and then closes
    // the HTTP server it was attached to. When it owns that closure this file
    // must not close the same server again; when it does not — no mounted
    // instance, partial initialization, or a closure that never reached HTTP
    // closure — the existing fallback below owns it.
    let httpClosureAttempted = false;
    try {
      const closure = await closeSockets();
      httpClosureAttempted = Boolean(closure && closure.httpClosureAttempted);
      if (closure && closure.httpCloseError) {
        console.error('❌ Error closing HTTP server:', closure.httpCloseError.message);
      } else if (httpClosureAttempted) {
        console.log('✓ HTTP server closed');
      }
      console.log('✓ Socket connections closed');
    } catch (socketError) {
      // A rejected closure is never treated as a successful one: the fallback
      // keeps ownership of the HTTP server.
      console.error('❌ Error closing socket connections:', socketError.message);
    }

    if (httpClosureAttempted) {
      await finishShutdown();
    } else {
      server.close(async (err) => {
        if (err) {
          console.error('❌ Error closing HTTP server:', err);
        } else {
          console.log('✓ HTTP server closed');
        }
        await finishShutdown();
      });
    }
  } else {
    process.exit(0);
  }
}

/**
 * Global Error Handlers
 */
process.on('uncaughtException', (error) => {
  console.error('❌ UNCAUGHT EXCEPTION:');
  console.error(error);

  // In production, you might want to log to external service
  if (process.env.NODE_ENV === 'production') {
    // TODO: Log to external error tracking service (e.g., Sentry)
  }

  // Attempt graceful shutdown
  gracefulShutdown('UNCAUGHT_EXCEPTION')
    .then(() => process.exit(1))
    .catch(() => process.exit(1));
});

process.on('unhandledRejection', (reason, promise) => {
  // Suppress Redis ECONNREFUSED rejections — expected when Redis is unavailable
  const msg = reason?.message || String(reason);
  if (msg.includes('ECONNREFUSED') && msg.includes('6379')) {
    // Silently ignore — Redis unavailability is already logged by redis.js / videoQueue.js
    return;
  }
  if (msg.includes('stopped reconnecting')) {
    return;
  }

  console.error('❌ UNHANDLED REJECTION:');
  console.error('Reason:', reason);
  console.error('Promise:', promise);

  // In production, log to external service
  if (process.env.NODE_ENV === 'production') {
    // TODO: Log to external error tracking service
  }

  // Don't exit on unhandled rejection in development
  if (process.env.NODE_ENV === 'production') {
    gracefulShutdown('UNHANDLED_REJECTION')
      .then(() => process.exit(1))
      .catch(() => process.exit(1));
  }
});

/**
 * Start Server
 */
async function startServer() {
  // Only start server if not in test mode
  if (process.env.NODE_ENV === 'test') {
    console.log('🧪 Test mode - skipping server startup');
    return;
  }

  try {
    // Test database connection before starting server
    console.log('🔌 Testing database connection...');
    try {
      await sequelize.authenticate();
      console.log('✓ Database connection established');

      // Auto-migrate: fix shows unique constraints for soft-delete compatibility
      try {
        // Check if old absolute unique constraints exist on shows table
        const [constraints] = await sequelize.query(`
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'shows'::regclass
          AND contype = 'u'
          AND conname IN ('shows_name_key', 'shows_slug_key')
        `);
        if (constraints.length > 0) {
          console.log('🔧 Migrating shows unique constraints for soft-delete compatibility...');
          for (const c of constraints) {
            await sequelize.query(`ALTER TABLE shows DROP CONSTRAINT IF EXISTS "${c.conname}" CASCADE`);
          }
          await sequelize.query('DROP INDEX IF EXISTS shows_name_unique_active CASCADE');
          await sequelize.query('DROP INDEX IF EXISTS shows_slug_unique_active CASCADE');
          await sequelize.query('CREATE UNIQUE INDEX shows_name_unique_active ON shows(name) WHERE deleted_at IS NULL');
          await sequelize.query('CREATE UNIQUE INDEX shows_slug_unique_active ON shows(slug) WHERE deleted_at IS NULL');
          console.log('✓ Shows unique constraints migrated');
        }
      } catch (migErr) {
        console.warn('⚠️  Auto-migration warning:', migErr.message);
      }
    } catch (dbError) {
      console.warn(
        '⚠️  Database not available, starting in degraded mode:',
        dbError.message.split('\n')[0]
      );
    }

    // Test Redis connection (non-blocking), but only when something in this
    // process needs Redis. With the export queue, the scene refinement queue
    // and the AI response cache all switched off there is no consumer, so
    // probing would be the only thing that opens a connection. The check is
    // made before the client is built, not after a failure is caught.
    // Three states, not two: the banner below must distinguish a probe that
    // was deliberately not made from one that failed. Declared here, in the
    // scope the listen callback closes over.
    let redisStatus = 'not probed';
    if (redisConsumersEnabled()) {
      console.log('🔌 Testing Redis connection...');
      const redisAvailable = await testRedisConnection();
      redisStatus = redisAvailable ? 'connected' : 'unavailable';
      if (!redisAvailable) {
        console.warn('⚠️  Redis not available - export queue will not function');
        console.warn('   Install Redis or start Docker: docker run -d -p 6379:6379 redis:alpine');
      }
    } else {
      console.log('🔌 Redis not probed: no Redis consumer is enabled');
    }

    // Create HTTP server (needed for Socket.io)
    const httpServer = http.createServer(app);

    // Initialize Socket.io
    console.log('🔌 Initializing Socket.io...');
    initializeSocket(httpServer, corsOptions);

    // Start HTTP server
    server = httpServer;
    server.listen(PORT, HOST, () => {
      console.log('\n🚀 Episode Metadata API Server Started');
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log(`✓ Server:      http://${HOST}:${PORT}`);
      console.log(`✓ Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`✓ API Version: ${process.env.API_VERSION || 'v1'}`);
      console.log(`✓ Socket.io:   enabled`);
      console.log(`✓ Redis:       ${REDIS_BANNER[redisStatus]}`);
      console.log(`✓ Export Queue: ${exportQueueBanner(redisStatus)}`);
      // Surface missing AI credentials at boot so operators see the
      // root cause in PM2 logs instead of hunting after a 503 in the UI.
      // Listed features fail soft when the key is absent: wardrobe auto-fill,
      // AI enhance, phone AI proposals, and the wardrobe image regenerator.
      if (!process.env.ANTHROPIC_API_KEY) {
        console.warn('⚠️  ANTHROPIC_API_KEY not set — AI features (wardrobe auto-fill, phone AI, image regen) will return 503.');
      }
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log('🔗 Ready to accept requests\n');

      // ── Auto-start scene generation worker in dev mode ──────────────
      // In production, PM2 runs a separate episode-worker process.
      // In dev, embed the scene generation worker so `npm run dev` handles everything.
      if (process.env.NODE_ENV !== 'production') {
        try {
          const sceneGenWorker = require('./workers/sceneGenerationWorker');
          sceneGenWorker.start();
          console.log('🎬 Scene generation worker started (embedded in dev server)');
        } catch (workerErr) {
          console.warn('⚠️  Scene generation worker failed to start:', workerErr.message);
        }
      }
    });

    // Handle server errors
    server.on('error', (error) => {
      console.error('❌ Server error:', error);

      if (error.code === 'EADDRINUSE') {
        console.error(`❌ Port ${PORT} is already in use`);
        console.error(`💡 Try: lsof -ti:${PORT} | xargs kill -9`);
        process.exit(1);
      } else if (error.code === 'EACCES') {
        console.error(`❌ Permission denied to bind to port ${PORT}`);
        console.error(`💡 Try using a port > 1024 or run with sudo`);
        process.exit(1);
      } else {
        console.error('❌ Unexpected server error:', error);
        process.exit(1);
      }
    });

    // Handle client errors (malformed requests, etc.)
    server.on('clientError', (err, socket) => {
      console.error('❌ Client error:', err.message);

      // Send error response if socket is still writable
      if (socket.writable && !socket.destroyed) {
        socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      }
    });

    // Handle connection events
    server.on('connection', (socket) => {
      // Set socket timeout to prevent hanging connections
      // Use 10 minutes — bulk generate can run 5 profiles × 20s each + DB writes
      socket.setTimeout(600000);

      socket.on('timeout', () => {
        // Only destroy truly idle sockets, not ones with active requests
        if (!socket.destroyed && !socket.writableFinished === false) {
          socket.end();
        }
      });
    });

    // Handle graceful shutdown signals
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    // Handle Windows-specific signals
    if (process.platform === 'win32') {
      process.on('SIGBREAK', () => gracefulShutdown('SIGBREAK'));
    }
  } catch (error) {
    console.error('❌ Failed to start server:');
    console.error(error);
    process.exit(1);
  }
}

// Start the server
if (require.main === module) {
  // Only start if this file is run directly
  startServer().catch((error) => {
    console.error('❌ Fatal error during server startup:');
    console.error(error);
    process.exit(1);
  });
}

module.exports = { app, startServer };
