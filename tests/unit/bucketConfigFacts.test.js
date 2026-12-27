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
    const f = facts.bucketFactsFromRead(ok(Buffer.from('')));
    expect(f.asset.selection).toBe('unset');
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
    expect(Object.keys(out.api).sort()).toEqual(['asset', 'footage', 'presence']);
    expect(Object.keys(out.api.presence).sort()).toEqual([...bc.ALL_VARIABLES].sort());
    expect(bc.validateFacts(out.api)).toBe(true);
  });
});
