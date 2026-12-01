// ============================================================================
// JEST CONFIGURATION - UNIT & INTEGRATION TESTING
// ============================================================================
//
// Two projects, one database each (#3966; Evoni, 2026-12-01).
//
// Some test files roll real migrations back and drop tables. Three of them do
// it in the database every other integration suite is using. With
// maxWorkers 1 that is not concurrent but sequential, one file after another
// -- and when a rollback refused halfway (the edit-tables migration rightly
// refuses to drop a protected table that still holds rows, and another
// suite's fixtures had left rows there) the suite's restore never ran, the
// schema was left two tables short, and every later file that touched those
// tables failed for reasons that looked like product bugs.
//
// So those three now run as the `migrations` project, against a disposable
// database of their own (tests/projects/migrationsAfterEnv.js), and the
// `default` project keeps the ordinary test database and excludes them.
//
// Assignment follows the FILE, not the command: naming a destructive file on
// the command line routes it through the project that owns it, so a targeted
// run gets the disposable database too.
//
// Both projects declare `setupFiles` and `setupFilesAfterEnv` themselves.
// This is not duplication for its own sake: Jest does NOT pass a root-level
// `setupFiles` down to a project (measured on the 29.7.0 in this repo), so
// leaving them at the root would silently disable the network guard and
// tests/setup.js -- the file that sets NODE_ENV and maps TEST_DATABASE_URL
// onto DATABASE_URL -- in every suite. `globalSetup`, `reporters`,
// `maxWorkers` and the coverage settings are run-wide and stay at the root.

// WHICH FILES MOVE, AND WHY ONLY THESE. Eight files were suspected. Each was
// read, 2026-12-01; only three act on the shared test database:
//
//   MOVED (they drop tables in the shared test database):
//     tests/integration/voiceStudio.integration.test.js
//       footageMigration.down() drops the footage tables; editMigration.down()
//       then throws on rows another suite left in edit_versions, so the
//       restore at the end of the test never runs. The proven cause of #3966.
//     tests/integration/lorePulseRename.integration.test.js
//       migration.down(sequelize.getQueryInterface()) on the shared database.
//     tests/integration/episodeWardrobeMigration.integration.test.js
//       migration.down(sequelize.getQueryInterface()) on the shared database.
//
//   NOT MOVED (they cannot damage the shared test database):
//     tests/integration/activityLogsMigration.integration.test.js
//       creates and drops a scratch database of its own and connects a
//       separate Sequelize to it; it reads DATABASE_URL only to find the
//       cluster. It already satisfies the rule, and it is named directly by
//       the a2-constraints-pg17 job, which would then need provisioning for
//       no gain.
//     tests/unit/migrations/create-feed-comments.test.js
//     tests/unit/migrations/teleprompter-remote-and-voice-clips.test.js
//     tests/unit/migrations/clear-pending-migrations-1942.test.js
//     tests/unit/models/eventTerms.models.test.js
//       all four drive the migration through a recorder standing in for
//       queryInterface (jest.fn createTable/dropTable), with no connection at
//       all; two also build a Sequelize on an unroutable port that is never
//       connected. Nothing they do reaches any database.
//
// Membership is by measured behaviour, not by filename: a file that starts
// dropping tables in the shared database belongs in the list below.

const DESTRUCTIVE_SUITES = [
  'tests/integration/voiceStudio.integration.test.js',
  'tests/integration/lorePulseRename.integration.test.js',
  'tests/integration/episodeWardrobeMigration.integration.test.js',
];
// The migrations project's own self-test: it proves the project's database
// override, the network guard's presence there, and that a failed migration
// in it cannot reach the ordinary test database. It belongs to the project
// but drops no schema table of its own, so it is listed separately from
// DESTRUCTIVE_SUITES rather than implying it is one of them.
const MIGRATION_PROJECT_SELF_TEST = 'tests/integration/migrationProjectIsolation.integration.test.js';
const MIGRATION_PROJECT_FILES = [...DESTRUCTIVE_SUITES, MIGRATION_PROJECT_SELF_TEST];

/** `tests/integration/x.test.js` -> a regex that matches only that path. */
const asPathPattern = (p) => `${p.replace(/[.]/g, '\\.')}$`;

const TEST_MATCH = [
  '**/tests/unit/**/*.test.js',
  '**/tests/integration/**/*.test.js',
  '**/tests/api/endpoints.test.js',
];

// 1316 *.test.js files exist under tests/; 1297 are collected by testMatch
// minus testPathIgnorePatterns. Derived fresh via
// `npx jest --listTests` diffed against `find tests -name '*.test.js'`
// (both counts and the 19-file diff re-measured at this basis, 2026-12-01;
// the previous comment's 162/144/18 no longer matched the tree) — the 19
// uncollected files are:
//
//   Dropped by testPathIgnorePatterns below (18), listed in the same
//   order as the patterns below, so the two read in parallel:
//     tests/unit/controllers/jobController.test.js
//     tests/unit/models/job.test.js
//     tests/unit/models/file.test.js
//     tests/unit/controllers/searchController.test.js
//     tests/unit/controllers/notification.test.js
//     tests/unit/controllers/presence.test.js
//     tests/unit/controllers/socket.test.js
//     tests/integration/jobs.test.js
//     tests/integration/files.test.js
//     tests/integration/notifications.integration.test.js
//     tests/integration/presence.integration.test.js
//     tests/integration/activity.integration.test.js
//     tests/integration/socket.integration.test.js
//     tests/integration/assets.integration.test.js
//     tests/integration/phase3a-integration.test.js
//     tests/integration/scenes.integration.test.js
//     tests/integration/search.test.js
//     tests/unit/controllers/scene.test.js
//
//   Plus the one file testMatch already excludes (19th):
//     tests/networkGuard/fixtures/stage3a.fixture.test.js
//
// No behavior change: this comment only names what the patterns below
// already drop and the one file testMatch already excludes.
// The same list applies to both projects: splitting the run changed which
// database a file uses, not which files run.
const IGNORED = [
  'jobController.test.js',
  'job.test.js',
  'file.test.js',
  'searchController.test.js',
  'notification.test.js',
  'presence.test.js',
  'socket.test.js',
  'jobs.test.js',
  'files.test.js',
  'notifications.integration.test.js',
  'presence.integration.test.js',
  'activity.integration.test.js',
  'socket.integration.test.js',
  'assets.integration.test.js',
  'phase3a-integration.test.js',
  'scenes.integration.test.js',
  'search.test.js',
  'scene.test.js',
];

const TRANSFORM_IGNORE = ['node_modules/(?!(uuid)/)'];

// Jest network guard (tests/networkGuard/, Stage 1: report-only). setupFiles installs it in
// every worker before each test file; afterEnv (first) attributes attempts and writes the
// heartbeat and file-end records; globalSetup and the reporter frame the run and write
// tmp/network-guard/report.json, which CI verifies (.github/workflows/validate.yml).
const SETUP_FILES = ['<rootDir>/tests/networkGuard/setup.js'];
const SETUP_AFTER_ENV = ['<rootDir>/tests/networkGuard/afterEnv.js', '<rootDir>/tests/setup.js'];

module.exports = {
  projects: [
    {
      displayName: 'default',
      rootDir: __dirname,
      testEnvironment: 'node',
      testMatch: TEST_MATCH,
      // The ordinary suites, minus the three that drop tables.
      testPathIgnorePatterns: [...IGNORED, ...MIGRATION_PROJECT_FILES.map(asPathPattern)],
      transformIgnorePatterns: TRANSFORM_IGNORE,
      setupFiles: SETUP_FILES,
      setupFilesAfterEnv: SETUP_AFTER_ENV,
    },
    {
      displayName: 'migrations',
      rootDir: __dirname,
      testEnvironment: 'node',
      // Exactly those three, plus the project's own self-test, by path.
      testMatch: MIGRATION_PROJECT_FILES.map((p) => `<rootDir>/${p}`),
      testPathIgnorePatterns: IGNORED,
      transformIgnorePatterns: TRANSFORM_IGNORE,
      setupFiles: SETUP_FILES,
      // The project's own entry comes LAST, after tests/setup.js, because
      // tests/setup.js is what maps TEST_DATABASE_URL onto DATABASE_URL: an
      // override placed earlier would simply be overwritten by it.
      setupFilesAfterEnv: [...SETUP_AFTER_ENV, '<rootDir>/tests/projects/migrationsAfterEnv.js'],
    },
  ],

  // Run-wide settings. Coverage, the guard's globalSetup and reporter, and the
  // worker limits are not per-project and stay here, unchanged.
  coverageDirectory: 'coverage',
  collectCoverageFrom: [
    'src/**/*.js',
    '!src/**/*.test.js',
    '!src/**/index.js',
  ],
  coverageThreshold: {
    global: {
      branches: 0,
      functions: 0,
      lines: 0,
      statements: 0,
    },
  },
  globalSetup: '<rootDir>/tests/networkGuard/globalSetup.js',
  reporters: ['default', '<rootDir>/tests/networkGuard/reporter.js'],
  detectOpenHandles: false,
  // One worker for the whole run, so test files still run one at a time --
  // across both projects, not one worker each.
  //
  // Both of these are globalConfig options, and both were checked against
  // `jest --showConfig` after the split: workerIdleMemoryLimit still
  // normalizes into globalConfig as 1536000000 with `projects` set, so the
  // worker-restart behaviour #2437 added is unchanged. Setting it on the
  // projects instead would be silently ignored.
  maxWorkers: 1,
  // The worker is restarted once it holds more than this after a file: each
  // test file that loads src/app.js leaves ~25 MB that is never collected,
  // and the single in-band process (npm test used --runInBand) reached the
  // 5 GB heap limit in CI (#2437, run 36893913676). Setting a limit makes
  // Jest use a real worker even at maxWorkers 1.
  workerIdleMemoryLimit: '1536MB',
};
