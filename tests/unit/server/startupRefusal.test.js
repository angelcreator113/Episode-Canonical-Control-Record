/**
 * Behavioural proof that a refused startup never reaches a service-dependent
 * module. Source order is not the evidence here: the API entrypoint is really
 * required, with ./app, ./models, ./config/redis and the export queue replaced
 * by factories that THROW if anything asks for them, so a guard that ran too
 * late would fail these cases rather than pass them.
 *
 * Nothing can construct a real client: every service module is doubled, and
 * the accepting cases are doubled the same way. No database, Redis, socket or
 * HTTP listener is created, and no identity file is read from a real server --
 * the refusal case points EPISODE_DEV_CONF at a directory that does not exist,
 * which is the missing-configuration case itself.
 */
const path = require('path');

const SERVICE_MODULES = ['../../../src/app', '../../../src/models', '../../../src/config/redis', '../../../src/queues/videoQueue'];
const FLAG = '--managed-development';
const NOWHERE = path.join('/nonexistent-episode-dev-conf', String(process.pid));

describe('a refused startup', () => {
  let argv; let env; let exitSpy; let errorSpy;

  beforeEach(() => {
    argv = process.argv;
    env = { ...process.env };
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    exitSpy = jest.spyOn(process, 'exit').mockImplementation((code) => {
      const err = new Error(`process.exit(${code})`);
      err.exitCode = code;
      throw err;
    });
  });

  afterEach(() => {
    process.argv = argv;
    process.env = env;
    jest.restoreAllMocks();
    jest.resetModules();
  });

  test('the API exits 78 and asks for no service module', () => {
    const asked = [];
    jest.isolateModules(() => {
      for (const m of SERVICE_MODULES) {
        jest.doMock(m, () => { asked.push(m); throw new Error(`${m} must not be loaded by a refused startup`); });
      }
      process.argv = ['node', 'server.js', FLAG];
      process.env.EPISODE_DEV_CONF = NOWHERE;
      let thrown = null;
      try {
        require('../../../src/server');
      } catch (err) {
        thrown = err;
      }
      expect(thrown).not.toBeNull();
      expect(thrown.exitCode).toBe(78);
    });
    expect(asked).toEqual([]);
    expect(exitSpy).toHaveBeenCalledWith(78);
  });

  test('the refusal it prints names no host, database or credential', () => {
    jest.isolateModules(() => {
      for (const m of SERVICE_MODULES) jest.doMock(m, () => { throw new Error('must not load'); });
      process.argv = ['node', 'server.js', FLAG];
      process.env.EPISODE_DEV_CONF = NOWHERE;
      try { require('../../../src/server'); } catch (err) { /* expected: the mocked exit */ }
    });
    const printed = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(printed).toMatch(/\[startup\] Refusing to start: /);
    for (const leak of ['127.0.0.1', 'localhost', 'password', 'postgresql://', NOWHERE]) {
      expect(printed).not.toContain(leak);
    }
  });

  test('without the managed development argument the API is not refused', () => {
    const asked = [];
    jest.isolateModules(() => {
      for (const m of SERVICE_MODULES) jest.doMock(m, () => { asked.push(m); return {}; });
      jest.doMock('http', () => ({ createServer: () => ({ listen: jest.fn(), on: jest.fn() }) }));
      jest.doMock('../../../src/sockets', () => ({ initializeSocket: jest.fn(), closeSockets: jest.fn() }));
      process.argv = ['node', 'server.js'];
      process.env.EPISODE_DEV_CONF = NOWHERE;
      require('../../../src/server');
    });
    expect(exitSpy).not.toHaveBeenCalledWith(78);
    expect(asked.length).toBeGreaterThan(0);
  });
});

describe('the accepting case\'s own import graph', () => {
  const fs = require('fs');

  test('every module src/server.js requires at load is either doubled here or inert', () => {
    // Not a source-order assertion: this reads the entrypoint's actual
    // top-level requires and fails if one appears that these tests neither
    // replace nor know to be free of service activity. A new service import
    // would break this case rather than slip past it.
    const src = fs.readFileSync(require.resolve('../../../src/server'), 'utf8');
    const head = src.split('async function startServer')[0];
    const required = [...head.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
    const doubled = ['./app', './models', './config/redis', './queues/videoQueue', './sockets', 'http'];
    // dotenv reads a file; deploymentIdentity and the resolver it loads require
    // only fs, os, path and the in-memory credential holder.
    const inert = ['dotenv', './config/deploymentIdentity'];
    for (const r of required) {
      expect(doubled.concat(inert)).toContain(r);
    }
    expect(required).toContain('./config/deploymentIdentity');
  });

  test('the shared validator itself pulls in no service', () => {
    const text = fs.readFileSync(require.resolve('../../../src/workers/workerCredentials'), 'utf8');
    const reqs = [...new Set([...text.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]))].sort();
    // fs and dotenv only: dotenv parses, and is given a buffer here rather than
    // reading a file or the environment. No database, queue or network client.
    expect(reqs).toEqual(['dotenv', 'fs']);
    expect(text).not.toMatch(/dotenv\.config\(/);
    expect(text).not.toMatch(/setInterval|setImmediate|new Bull|createClient|sequelize/i);
  });

  test('neither configuration module reaches a service client at load', () => {
    for (const f of ['../../../src/config/deploymentIdentity', '../../../src/config/resolveDbConfig']) {
      const text = fs.readFileSync(require.resolve(f), 'utf8');
      const reqs = [...new Set([...text.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]))].sort();
      for (const r of reqs) {
        expect(['fs', 'os', 'path', './resolveDbConfig', './dbCredentials', '../workers/workerCredentials']).toContain(r);
      }
      if (f.endsWith('resolveDbConfig')) expect(reqs).toEqual([]);
      // ../workers/workerCredentials is the authorized shared validator: one
      // secure-file mechanism for the credential file and the identity file.
      // The list stays exact, so a service import still breaks this case.
      else expect(reqs).toEqual(['../workers/workerCredentials', './dbCredentials', './resolveDbConfig', 'fs', 'os', 'path']);
    }
  });
});

describe('a refused worker startup', () => {
  const { decideStartup } = require('../../../src/workers/workerStartup');
  const missingFs = { readFileSync: () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; } };

  test('it refuses on the managed path without loading a renderer or a scene worker', () => {
    const loadRenderer = jest.fn();
    const loadSceneWorker = jest.fn();
    const d = decideStartup(
      { GENERATION_WORKER_ENABLED: 'true', NODE_ENV: 'development', DB_HOST: '127.0.0.1' },
      { argv: ['node', 'start.js', FLAG], fs: missingFs, loadRenderer, loadSceneWorker },
    );
    expect(d.action).toBe('refuse');
    expect(d.message).toMatch(/^Refusing to start: /);
    expect(loadRenderer).not.toHaveBeenCalled();
    expect(loadSceneWorker).not.toHaveBeenCalled();
  });

  test('a disabled worker still reports disabled, not refused', () => {
    const d = decideStartup({ GENERATION_WORKER_ENABLED: 'false', NODE_ENV: 'development' }, { argv: ['node', 'start.js', FLAG], fs: missingFs });
    expect(d.action).toBe('disabled');
  });

  test('off the managed path the worker decides exactly as before', () => {
    const d = decideStartup({ GENERATION_WORKER_ENABLED: 'true', NODE_ENV: 'development' }, { argv: ['node', 'start.js'], fs: missingFs });
    expect(d).toEqual({ action: 'run', identity: 'shared', credentials: null });
  });
});

describe('the development PM2 configuration', () => {
  const fs = require('fs');
  const text = fs.readFileSync(require.resolve('../../../ecosystem.dev.config.js'), 'utf8');

  test('both development processes carry the managed development selector', () => {
    expect(text.match(/args: '--managed-development'/g)).toHaveLength(2);
  });

  test('both stop on exit 78 rather than restarting in a loop', () => {
    expect(text.match(/stop_exit_codes: \[78\]/g)).toHaveLength(2);
  });

  test('the production ecosystem file is untouched by this control', () => {
    const prod = fs.readFileSync(require.resolve('../../../ecosystem.config.js'), 'utf8');
    expect(prod).not.toContain('--managed-development');
  });
});
