#!/usr/bin/env node
/**
 * Tests the Node program embedded in A1-context-v1.ps1 (Tier 2B).
 *
 * The program is EXTRACTED from the PowerShell script, so these cases
 * exercise the text actually sent to the box rather than a copy that can
 * drift from it. The real installed modules are used -- scriptRevision and
 * voiceLineContext from this checkout, which is code-identical to the
 * installed revision -- and synthetic scripts stand in for the episode, so
 * nothing here touches a database, the box or the fixture.
 *
 * It also asserts the data-handling rule: no script text, line words or
 * speaker name may appear in the program's output.
 *
 * Run:  node scripts/d5b/test-context-program.js [path-to-A1-context-vN.ps1]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const SRC = process.argv[2] || 'scripts/d5b/A1-context-v1.ps1';
const repo = process.cwd();
const ps = fs.readFileSync(SRC, 'utf8').replace(/\r/g, '');
const m = ps.match(/node - <<'JS'\n([\s\S]*?)\nJS\n/);
if (!m) { console.error('FAIL: could not extract the Node program from ' + SRC); process.exit(2); }
const prog = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'a1ctx-')), 'prog.js');
fs.writeFileSync(prog, m[1]);
console.log('extracted ' + m[1].split('\n').length + ' lines of program from ' + SRC);

const { scriptRevision } = require(repo + '/src/utils/scriptRevision');
const lc = require(repo + '/src/utils/voiceLineContext');

// '## BEAT: n' is the header syntax voiceLineContext.js:52 accepts. An
// earlier version of this test used 'BEAT 1', which parses as an ordinary
// narration line, so every beat collapsed into one null beat and the case
// under test was never exercised. Hence the fixture assertion below.
const WORDS = 'Testing media delivery.';
const S1 = ['## BEAT: 1', 'DEVTESTER: ' + WORDS, 'LALA: Second line here.', '', '## BEAT: 2', 'LALA: Another beat.'].join('\n');
const c1 = lc.lineContexts(S1);
const ctx = c1.all.find((x) => x.words === WORDS);
if (!ctx) { console.error('FAIL: the fixture script did not parse the approved line'); process.exit(2); }
if (ctx.beat_number !== 1 || ctx.line_index !== 0) {
  console.error('FAIL: the fixture line is at beat ' + ctx.beat_number + ' index ' + ctx.line_index + ', expected beat 1 index 0');
  process.exit(2);
}
console.log('fixture: beat=' + ctx.beat_number + ' index=' + ctx.line_index + ' beats=' + [...c1.beats.keys()].join(',') + ' lines=' + c1.all.length);
const APPROVED = { assoc: lc.associationOf(ctx), ahash: ctx.context_hash, rev: scriptRevision(S1, null) };

let pass = 0; let fail = 0;
function run(label, script, seq, pseq, expState, expReason, mustDiffer) {
  // A mutation that silently did nothing would otherwise read as a result.
  if (mustDiffer && script === S1) {
    console.log('  FAIL ' + label + ' -- the mutation was a NO-OP; the test is wrong, not the program');
    fail++; return;
  }
  const d = {
    seq: String(seq), script, keys: null,
    ctx: APPROVED.assoc, ahash: APPROVED.ahash, prev: APPROVED.rev, pseq: String(pseq),
  };
  const out = execFileSync('node', ['-'], {
    input: fs.readFileSync(prog, 'utf8'),
    env: Object.assign({}, process.env, { A1DATA: JSON.stringify(d) }),
    cwd: repo, encoding: 'utf8',
  });
  const g = (k) => { const mm = out.match(new RegExp('T2-' + k + '\\|([^\\n]*)')); return mm ? mm[1] : null; };
  let ok = g('STATE') === expState && (expReason === null || g('REASON') === expReason);
  for (const secret of [WORDS, 'Second line here', 'Another beat', 'DEVTESTER', 'LALA', '## BEAT']) {
    if (out.indexOf(secret) !== -1) { console.log('        *** LEAK: the output contained "' + secret + '"'); ok = false; }
  }
  console.log((ok ? '  ok   ' : '  FAIL ') + label.padEnd(42)
    + 'state=' + String(g('STATE')).padEnd(13)
    + 'reason=' + String(g('REASON')).padEnd(20)
    + 'resolve=' + String(g('RESOLVE-STATUS')).padEnd(9)
    + 'pins=' + g('PINS-MATCH'));
  if (!ok) { console.log('        expected state=' + expState + ' reason=' + expReason); fail++; } else { pass++; }
}

console.log('\nevaluate() decisions 7+ reproduced over synthetic scripts:');
run('unchanged script, pins match',        S1, 2, 2, 'current',      '-',                  false);
run('script saved (seq moved)',            S1, 3, 2, 'needs_review', 'script_saved',       false);
run('neighbour line edited',               S1.replace('Second line here.', 'Second line CHANGED.'), 2, 2, 'needs_review', 'neighbours_changed', true);
run('the approved line itself edited',     S1.replace(WORDS, 'Totally different words.'),  2, 2, 'unbound', 'words_changed', true);
run('the beat is gone',                    S1.replace('## BEAT: 1\n', ''),                 2, 2, 'unbound', 'beat_missing',  true);
run('an identical line added elsewhere',   S1 + '\nDEVTESTER: ' + WORDS,                   2, 2, 'needs_review', 'script_saved', true);
run('empty script',                        '',                                             2, 2, 'unbound', null,            true);

console.log('\npassed ' + pass + ', failed ' + fail);
process.exit(fail === 0 ? 0 : 1);
