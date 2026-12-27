/**
 * tests/unit/bucketConfigFacts.test.js — composing the existing environ parser
 * with the validated bucket classifier.
 *
 * Synthetic buffers and synthetic process records only. No real process
 * environment is read, PM2 is never invoked, and requiring readiness.js runs no
 * CLI (its entry point is behind `require.main === module`), so this suite
 * opens no socket and attempts no Redis connection (Stage 3a decision C).
 */

const facts = require('../../scripts/diagnostics/bucketConfigFacts');
const bc = require('../../scripts/diagnostics/bucketClassification');

const FOOTAGE = 'episode-metadata-raw-footage-dev';
const APPROVED = 'episode-metadata-storage-dev';
const STRANGER = 'some-other-bucket-nobody-approved';
const TOKEN = 'sk-ant-SYNTHETICNOTAREALKEY0000';
const SIGNED = 'https://example.invalid/o.mp4?X-Amz-Signature=deadbeef';

const buf = (...entries) => Buffer.from(`${entries.join('\0')}\0`);
const ok = (buffer) => ({ status: 'ok', buffer });
const allUnknown = (f) => bc.ALL_VARIABLES.every((v) => f.presence[v] === 'unknown');

describe('valid environ input', () => {
  it('classifies a well-formed block', () => {
    const f = facts.bucketFactsFromRead(ok(buf('PATH=/usr/bin', `AWS_S3_BUCKET=${FOOTAGE}`, 'NODE_ENV=production')));
    expect(f.asset).toEqual({ selection: 'raw-footage-bucket', winning_variable: 'AWS_S3_BUCKET' });
    expect(f.presence.AWS_S3_BUCKET).toBe('set');
    expect(bc.validateFacts(f)).toBe(true);
  });

  it('tolerates repeated trailing NUL characters', () => {
    const f = facts.bucketFactsFromRead(ok(Buffer.from(`S3_PRIMARY_BUCKET=${APPROVED}\0\0\0`)));
    expect(f.asset).toEqual({ selection: 'other-approved-asset-bucket', winning_variable: 'S3_PRIMARY_BUCKET' });
  });

  it('keeps equals signs inside a value', () => {
    const f = facts.bucketFactsFromRead(ok(buf(`OTHER=a=b=c`, `AWS_S3_BUCKET=${APPROVED}`)));
    expect(f.asset.winning_variable).toBe('AWS_S3_BUCKET');
    expect(f.asset.selection).toBe('other-approved-asset-bucket');
  });

  it('reads an entry with no trailing NUL at the end of the block', () => {
    const f = facts.bucketFactsFromRead(ok(Buffer.from(`PATH=/bin\0AWS_S3_BUCKET=${APPROVED}`)));
    expect(f.asset.winning_variable).toBe('AWS_S3_BUCKET');
  });
});

describe('empty, absent and malformed entries', () => {
  it('treats an empty value as empty, not as a selection', () => {
    const f = facts.bucketFactsFromRead(ok(buf('AWS_S3_BUCKET=', `S3_ASSET_BUCKET=${APPROVED}`)));
    expect(f.presence.AWS_S3_BUCKET).toBe('empty');
    expect(f.asset.winning_variable).toBe('S3_ASSET_BUCKET');
  });

  it('treats a variable that is not in the block as absent', () => {
    const f = facts.bucketFactsFromRead(ok(buf('PATH=/bin')));
    expect(f.presence.S3_RAW_FOOTAGE_BUCKET).toBe('absent');
    expect(f.footage).toEqual({ selection: 'unset', winning_variable: null });
  });

  it('skips entries with no equals sign', () => {
    const f = facts.bucketFactsFromRead(ok(buf('JUSTAKEY', `AWS_S3_BUCKET=${APPROVED}`)));
    expect(f.asset.winning_variable).toBe('AWS_S3_BUCKET');
  });

  it('skips an entry whose variable name is empty', () => {
    const f = facts.bucketFactsFromRead(ok(buf('=orphan', `AWS_S3_BUCKET=${APPROVED}`)));
    expect(f.asset.winning_variable).toBe('AWS_S3_BUCKET');
    expect(bc.validateFacts(f)).toBe(true);
  });

  it('returns indeterminate for an entirely unparseable block', () => {
    // This test's NAME was right and its assertion was not: before 2026-12-27 it
    // expected `unset`, which is a determinate verdict about a block that parsed
    // to nothing at all. Section D resolved it -- an empty parse is now treated
    // as a failed read, so the name and the behaviour agree.
    const f = facts.bucketFactsFromRead(ok(Buffer.from('')));
    expect(f.asset.selection).toBe('indeterminate');
    expect(f.footage_approval).toBe('indeterminate');
    expect(f.legacy_support).toBe('indeterminate');
    expect(bc.validateFacts(f)).toBe(true);
  });

  it('never turns an unsuccessful or incomplete read into a definitive refusal', () => {
    // Every way a collection can fail, and the one verdict none of them may
    // produce: `not-approved-for-signing` is a claim about a configuration that
    // WAS observed. {} is not proof of successful collection.
    const unsuccessful = [
      ['no read at all', undefined],
      ['a null read', null],
      ['an array pretending to be a read', []],
      ['an unknown status', { status: 'weird', buffer: buf('AWS_S3_BUCKET=x') }],
      ['the reader reporting unreadable', { status: 'unreadable', buffer: null }],
      ['the reader reporting incomplete', { status: 'incomplete', buffer: null }],
      ['a null buffer under an ok status', { status: 'ok', buffer: null }],
      ['an empty block', ok(Buffer.from(''))],
      ['a block of NULs only', ok(Buffer.from('\0\0\0'))],
      ['entries with no separator', ok(Buffer.from('garbage\0more-garbage\0'))],
      ['an entry whose name is empty', ok(Buffer.from('=value\0'))],
    ];
    for (const [label, read] of unsuccessful) {
      const f = facts.bucketFactsFromRead(read);
      expect([label, f.footage_approval]).toEqual([label, 'indeterminate']);
      expect([label, f.legacy_support]).toEqual([label, 'indeterminate']);
      expect([label, bc.validateFacts(f)]).toEqual([label, true]);
    }
  });

  it('still classifies a read that succeeded and simply holds no bucket variables', () => {
    // The counterpart: this one WAS observed, so a refusal here is a real fact
    // and must not be softened into indeterminate.
    const f = facts.bucketFactsFromRead(ok(buf('PATH=/usr/bin', 'HOME=/root')));
    expect(f.asset.selection).toBe('unset');
    expect(f.legacy_support).toBe('none-configured');
    expect(f.footage_approval).toBe('not-approved-for-signing');
    expect(bc.validateFacts(f)).toBe(true);
  });
});

describe('missing and untrustworthy reads fail closed', () => {
  it('returns indeterminate when there is no read at all', () => {
    for (const bad of [null, undefined, [], 'string', 7]) {
      const f = facts.bucketFactsFromRead(bad);
      expect(f.asset.selection).toBe('indeterminate');
      expect(allUnknown(f)).toBe(true);
    }
  });

  it('honours the reader when it reports the read failed or came up short', () => {
    for (const status of ['unreadable', 'incomplete', 'partial', '', undefined]) {
      const f = facts.bucketFactsFromRead({ status, buffer: buf(`AWS_S3_BUCKET=${FOOTAGE}`) });
      expect(f.asset.selection).toBe('indeterminate');
      expect(allUnknown(f)).toBe(true);
    }
  });

  it('never reports an untrustworthy read as a conclusively unset configuration', () => {
    const f = facts.bucketFactsFromRead({ status: 'incomplete', buffer: Buffer.from('') });
    expect(f.asset.selection).not.toBe('unset');
    expect(f.footage.selection).not.toBe('unset');
  });

  it('returns indeterminate when the parser rejects the buffer', () => {
    expect(facts.bucketFactsFromRead({ status: 'ok', buffer: null }).asset.selection).toBe('indeterminate');
  });
});

describe('ambiguous duplicate definitions', () => {
  it('detects a relevant variable defined twice', () => {
    expect(facts.hasAmbiguousDuplicate(buf(`AWS_S3_BUCKET=${APPROVED}`, `AWS_S3_BUCKET=${FOOTAGE}`))).toBe(true);
  });

  it('ignores duplicates of variables it does not classify', () => {
    expect(facts.hasAmbiguousDuplicate(buf('PATH=/a', 'PATH=/b', `AWS_S3_BUCKET=${APPROVED}`))).toBe(false);
  });

  it('fails closed rather than choosing between two definitions', () => {
    const f = facts.bucketFactsFromRead(ok(buf(`AWS_S3_BUCKET=${APPROVED}`, `AWS_S3_BUCKET=${FOOTAGE}`)));
    expect(f.asset.selection).toBe('indeterminate');
    expect(allUnknown(f)).toBe(true);
  });
});

describe('several synthetic process records', () => {
  it('classifies each process independently', () => {
    const out = facts.bucketFactsForProcesses([
      { name: 'api', read: ok(buf(`AWS_S3_BUCKET=${FOOTAGE}`)) },
      { name: 'worker', read: ok(buf(`S3_PRIMARY_BUCKET=${APPROVED}`)) },
      { name: 'voice', read: ok(buf(`S3_ASSET_BUCKET=${STRANGER}`)) },
      { name: 'unreadable-one', read: { status: 'unreadable' } },
    ]);
    expect(out.api.asset.selection).toBe('raw-footage-bucket');
    expect(out.worker.asset.selection).toBe('other-approved-asset-bucket');
    expect(out.voice.asset.selection).toBe('unapproved-or-unknown-bucket');
    expect(out['unreadable-one'].asset.selection).toBe('indeterminate');
    for (const f of Object.values(out)) expect(bc.validateFacts(f)).toBe(true);
  });

  it('skips records with no usable name and tolerates a non-array', () => {
    expect(Object.keys(facts.bucketFactsForProcesses([{ read: ok(buf('PATH=/bin')) }, { name: '' }]))).toEqual([]);
    expect(facts.bucketFactsForProcesses(null)).toEqual({});
  });
});

describe('nothing supplied ever reaches the output', () => {
  it('emits no bucket name, token, signed URL or unrelated field', () => {
    const out = JSON.stringify(facts.bucketFactsForProcesses([
      { name: 'api', read: ok(buf(
        `AWS_S3_BUCKET=${FOOTAGE}`, `S3_ASSET_BUCKET=${STRANGER}`, `S3_RAW_FOOTAGE_BUCKET=${FOOTAGE}`,
        `ANTHROPIC_API_KEY=${TOKEN}`, `SOME_SIGNED_URL=${SIGNED}`, 'DATABASE_URL=postgres://u:p@h/db',
      )) },
    ]));
    for (const leak of [FOOTAGE, APPROVED, STRANGER, TOKEN, SIGNED, 'ANTHROPIC_API_KEY', 'DATABASE_URL', 'postgres://']) {
      expect(out).not.toContain(leak);
    }
  });

  it('emits exactly the contract for every process', () => {
    const out = facts.bucketFactsForProcesses([{ name: 'api', read: ok(buf(`AWS_S3_BUCKET=${APPROVED}`)) }]);
    // Against the contract itself, not a copy of it, so a new fact cannot pass
    // here while the contract and the emitted shape disagree.
    expect(Object.keys(out.api).sort()).toEqual([...bc.FACT_KEYS].sort());
    expect(Object.keys(out.api.presence).sort()).toEqual([...bc.ALL_VARIABLES].sort());
    expect(bc.validateFacts(out.api)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Collection through the existing reader, with injected I/O. No real process is
// read, no process manager is invoked, and the synthetic /proc fixture mirrors
// the one the readiness suite already uses.
// ---------------------------------------------------------------------------

const { readProcEnviron } = require('../../scripts/diagnostics/readiness');

const PID = 4242;
const statLine = (starttime) => [
  String(PID), '(node (worker) x)', 'S',
  ...Array.from({ length: 18 }, (_, i) => String(i)),
  String(starttime), '123', '456',
].join(' ');

const procIo = (over = {}) => ({
  readFile: (p) => {
    if (p === `/proc/${PID}/stat`) return statLine('998877');
    if (p === `/proc/${PID}/environ`) return buf(`AWS_S3_BUCKET=${FOOTAGE}`, 'PATH=/usr/bin');
    if (p === `/proc/${PID}/cmdline`) return Buffer.from('node\0src/server.js\0');
    const e = new Error('ENOENT'); throw e;
  },
  ...over,
});

describe('collection through the existing reader', () => {
  it('classifies a valid, stable process', () => {
    const f = facts.bucketFactsFromProcess(PID, procIo(), readProcEnviron);
    expect(f.asset).toEqual({ selection: 'raw-footage-bucket', winning_variable: 'AWS_S3_BUCKET' });
    expect(bc.validateFacts(f)).toBe(true);
  });

  it('fails closed on an invalid pid', () => {
    for (const bad of [null, 0, -1, 1.5, '4242']) {
      expect(facts.bucketFactsFromProcess(bad, procIo(), readProcEnviron).asset.selection).toBe('indeterminate');
    }
  });

  it('fails closed when the process exits during collection', () => {
    const io = procIo({
      readFile: (p) => {
        if (p === `/proc/${PID}/stat`) return statLine('998877');
        if (p === `/proc/${PID}/environ`) return buf(`AWS_S3_BUCKET=${FOOTAGE}`);
        throw new Error('ENOENT');            // cmdline is gone
      },
    });
    expect(readProcEnviron(PID, io, 'node').why).toBe('the process disappeared during inspection');
    expect(facts.bucketFactsFromProcess(PID, io, readProcEnviron).asset.selection).toBe('indeterminate');
  });

  it('fails closed on pid reuse or an identity change', () => {
    let n = 0;
    const io = procIo({
      readFile: (p) => {
        if (p === `/proc/${PID}/stat`) return statLine(n++ === 0 ? '998877' : '999999');
        if (p === `/proc/${PID}/environ`) return buf(`AWS_S3_BUCKET=${FOOTAGE}`);
        if (p === `/proc/${PID}/cmdline`) return Buffer.from('node\0');
        throw new Error('ENOENT');
      },
    });
    expect(readProcEnviron(PID, io, 'node').why).toBe('the process identity changed during inspection');
    expect(facts.bucketFactsFromProcess(PID, procIo({
      readFile: (p) => {
        if (p === `/proc/${PID}/stat`) return statLine('998877');
        if (p === `/proc/${PID}/environ`) return buf(`AWS_S3_BUCKET=${FOOTAGE}`);
        if (p === `/proc/${PID}/cmdline`) return Buffer.from('python\0');   // not node
        throw new Error('ENOENT');
      },
    }), readProcEnviron).asset.selection).toBe('indeterminate');
  });

  it('fails closed when the environment cannot be read', () => {
    const io = procIo({
      readFile: (p) => {
        if (p === `/proc/${PID}/stat`) return statLine('998877');
        throw new Error('EACCES');
      },
    });
    expect(facts.bucketFactsFromProcess(PID, io, readProcEnviron).asset.selection).toBe('indeterminate');
  });

  it('fails closed on a duplicate relevant definition, detected before it collapses', () => {
    const io = procIo({
      readFile: (p) => {
        if (p === `/proc/${PID}/stat`) return statLine('998877');
        if (p === `/proc/${PID}/environ`) return buf(`AWS_S3_BUCKET=${APPROVED}`, `AWS_S3_BUCKET=${FOOTAGE}`);
        if (p === `/proc/${PID}/cmdline`) return Buffer.from('node\0');
        throw new Error('ENOENT');
      },
    });
    const read = readProcEnviron(PID, io, 'node', facts.hasAmbiguousDuplicate);
    expect(read.probe).toBe(true);
    expect(Object.keys(read.env)).toContain('AWS_S3_BUCKET');     // collapsed in the parsed object
    expect(facts.bucketFactsFromProcess(PID, io, readProcEnviron).asset.selection).toBe('indeterminate');
  });

  it('handles a malformed block without throwing', () => {
    const io = procIo({
      readFile: (p) => {
        if (p === `/proc/${PID}/stat`) return statLine('998877');
        if (p === `/proc/${PID}/environ`) return Buffer.from('NOEQUALS\0=orphan\0\0');
        if (p === `/proc/${PID}/cmdline`) return Buffer.from('node\0');
        throw new Error('ENOENT');
      },
    });
    expect(facts.bucketFactsFromProcess(PID, io, readProcEnviron).asset.selection).toBe('unset');
  });

  it('fails closed when the reader itself throws or answers oddly', () => {
    expect(facts.bucketFactsFromProcess(PID, procIo(), () => { throw new Error('x'); }).asset.selection).toBe('indeterminate');
    expect(facts.bucketFactsFromProcess(PID, procIo(), () => null).asset.selection).toBe('indeterminate');
    expect(facts.bucketFactsFromProcess(PID, procIo(), 'not a function').asset.selection).toBe('indeterminate');
  });

  it('leaves the existing reader behaviour untouched for its current callers', () => {
    const three = readProcEnviron(PID, procIo(), 'node');
    expect(Object.keys(three).sort()).toEqual(['env', 'why']);        // no probe key
    expect(three.why).toBeNull();
    const two = readProcEnviron(PID, procIo());
    expect(Object.keys(two).sort()).toEqual(['env', 'why']);
    expect(readProcEnviron(0, procIo()).why).toBe('no pid in the inspected list');
    const probed = readProcEnviron(PID, procIo(), 'node', () => false);
    expect(Object.keys(probed).sort()).toEqual(['env', 'probe', 'why']);
    expect(readProcEnviron(PID, procIo(), 'node', () => 'truthy string').probe).toBe(false);
  });
});

describe('passive process identification', () => {
  const owner = 'ubuntu';
  const daemon = { pid: 1001, owner };
  const api = { name: 'episode-api-prod-hotfix', pid: 2001, owner };
  const worker = { name: 'episode-worker', pid: 2002, owner };

  it('establishes declared processes owned by the established daemon owner', () => {
    const r = facts.reconcileProcesses({ daemon, processes: [api, worker] });
    expect(r.daemon_owner_established).toBe(true);
    expect(r.identity).toEqual({ api: 'established', worker: 'established', voice: 'not-established' });
    expect(r.unexpected_process_identity).toBe(false);
    expect(r.unassociated_process).toBe(false);
  });

  it('fails closed when daemon ownership cannot be established', () => {
    for (const d of [null, undefined, {}, { pid: 1001 }, { owner }, { pid: 0, owner }, { pid: 1001, owner: '' }]) {
      const r = facts.reconcileProcesses({ daemon: d, processes: [api, worker] });
      expect(r.daemon_owner_established).toBe(false);
      expect(Object.values(r.identity)).toEqual(['not-established', 'not-established', 'not-established']);
    }
  });

  it('treats a second process under one label as ambiguity, not an extra instance', () => {
    const r = facts.reconcileProcesses({ daemon, processes: [api, { ...api, pid: 2009 }] });
    expect(r.identity.api).toBe('ambiguous');
    expect(facts.EXPECTED_INSTANCES.api).toBe(1);
  });

  it('counts an expected number of instances as established', () => {
    const r = facts.reconcileProcesses({ daemon, processes: [worker] });
    expect(r.identity.worker).toBe('established');
  });

  it('refuses an unexpected process identity and never emits its name', () => {
    const r = facts.reconcileProcesses({
      daemon,
      processes: [api, { name: 'some-other-node-thing', pid: 2050, owner }, 'junk', { name: 'episode-worker', pid: 0, owner }],
    });
    expect(r.unexpected_process_identity).toBe(true);
    expect(r.identity.worker).toBe('not-established');
    expect(Object.keys(r.identity).sort()).toEqual(['api', 'voice', 'worker']);
    expect(JSON.stringify(r)).not.toContain('some-other-node-thing');
  });

  it('refuses a process that is not associated with the daemon owner', () => {
    const r = facts.reconcileProcesses({ daemon, processes: [{ ...api, owner: 'someone-else' }] });
    expect(r.unassociated_process).toBe(true);
    expect(r.identity.api).toBe('not-established');
    expect(JSON.stringify(r)).not.toContain('someone-else');
  });

  it('reports indeterminate facts for any label whose identity did not reconcile', () => {
    const out = facts.bucketFactsByLabel(
      { daemon, processes: [api] },
      { api: PID, worker: PID, voice: PID },
      procIo(), readProcEnviron,
    );
    expect(out.facts.api.asset.selection).toBe('raw-footage-bucket');
    expect(out.facts.worker.asset.selection).toBe('indeterminate');
    expect(out.facts.voice.asset.selection).toBe('indeterminate');
    expect(Object.keys(out.facts).sort()).toEqual(['api', 'voice', 'worker']);
  });

  it('discloses no value, name, command line or discovered label', () => {
    const io = procIo({
      readFile: (p) => {
        if (p === `/proc/${PID}/stat`) return statLine('998877');
        if (p === `/proc/${PID}/environ`) return buf(
          `AWS_S3_BUCKET=${FOOTAGE}`, `ANTHROPIC_API_KEY=${TOKEN}`, `URL=${SIGNED}`,
          'DATABASE_URL=postgres://u:p@h/db',
        );
        if (p === `/proc/${PID}/cmdline`) return Buffer.from('node\0/home/ubuntu/episode-metadata/src/server.js\0');
        throw new Error('ENOENT');
      },
    });
    const text = JSON.stringify(facts.bucketFactsByLabel(
      { daemon, processes: [api, { name: 'rogue-process', pid: 9, owner: 'root' }] },
      { api: PID }, io, readProcEnviron,
    ));
    for (const leak of [FOOTAGE, APPROVED, STRANGER, TOKEN, SIGNED, 'postgres://', 'episode-api-prod-hotfix',
      'rogue-process', 'src/server.js', '/home/ubuntu', 'ubuntu', String(PID)]) {
      expect(text).not.toContain(leak);
    }
  });
});
