/**
 * The Content-Disposition value, on its own (D8-2V, Evoni, 2026-12-24).
 *
 * An export file name is whatever the job recorded. No code in this repository
 * produces it, so this suite treats it as input of unestablished provenance:
 * Unicode, malformed Unicode, control characters, path separators, quotes,
 * nothing at all. The header it builds must stay readable by an old client,
 * carry the real name for a modern one, and never put CR, LF or NUL in a
 * header.
 *
 * Pure: no HTTP, no mock, no storage, no provider, no model, no environment.
 */

const { contentDisposition } = require('../../../src/utils/contentDisposition');

const FALLBACK = 'export-job-1.mp4';
const with_ = (name, options) => contentDisposition(name, options);

describe('1 — an ordinary ASCII name is passed through untouched', () => {
  test('the common case is byte-identical to what the route sent before', () => {
    expect(with_('Lala S01E01 final cut.mp4', { fallback: FALLBACK }))
      .toBe('attachment; filename="Lala S01E01 final cut.mp4"');
  });

  test('no filename* is added when the quoted form already says everything', () => {
    expect(with_('export-job-1.mp4', { fallback: FALLBACK })).not.toContain('filename*');
  });

  test('punctuation in a legitimate name is kept, not stripped', () => {
    expect(with_("Lala's cut (final) v2!.mp4", { fallback: FALLBACK }))
      .toBe('attachment; filename="Lala\'s cut (final) v2!.mp4"');
  });
});

describe('2 — Unicode: the real name travels in filename*', () => {
  test('an em dash folds to a hyphen in the quoted form and survives in filename*', () => {
    expect(with_('Lala S01E01 \u2014 final cut.mp4', { fallback: FALLBACK })).toBe(
      'attachment; filename="Lala S01E01 - final cut.mp4"; '
      + "filename*=UTF-8''Lala%20S01E01%20%E2%80%94%20final%20cut.mp4",
    );
  });

  test('an accented letter is dropped from the quoted form and encoded in filename*', () => {
    expect(with_('\u00c9pisode.mp4', { fallback: FALLBACK }))
      .toBe("attachment; filename=\"pisode.mp4\"; filename*=UTF-8''%C3%89pisode.mp4");
  });

  test('emoji and other supplementary characters survive as whole pairs', () => {
    expect(with_('party \u{1F389}.mp4', { fallback: FALLBACK }))
      .toBe("attachment; filename=\"party .mp4\"; filename*=UTF-8''party%20%F0%9F%8E%89.mp4");
  });

  test('a name with no ASCII stem at all uses the supplied fallback, not its extension', () => {
    // asciiOf('\u65e5\u672c\u8a9e.mp4') is '.mp4' -- an extension and no stem,
    // which must NOT pass for a file name (D8-2V 5D).
    expect(with_('\u65e5\u672c\u8a9e.mp4', { fallback: FALLBACK })).toBe(
      'attachment; filename="export-job-1.mp4"; '
      + "filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.mp4",
    );
  });

  test('a fallback without an extension keeps the real one', () => {
    expect(with_('\u65e5\u672c\u8a9e.mp4', { fallback: 'export' }))
      .toContain('filename="export.mp4"');
  });
});

describe('3 — malformed Unicode cannot break the header', () => {
  test('a lone high surrogate becomes U+FFFD and the rest of the name survives', () => {
    expect(with_('bad\uD800name.mp4', { fallback: FALLBACK })).toBe(
      "attachment; filename=\"badname.mp4\"; filename*=UTF-8''bad%EF%BF%BDname.mp4",
    );
  });

  test('a lone low surrogate is handled the same way', () => {
    expect(with_('bad\uDC00name.mp4', { fallback: FALLBACK }))
      .toContain("filename*=UTF-8''bad%EF%BF%BDname.mp4");
  });

  test('a valid pair beside a lone surrogate keeps the pair intact', () => {
    expect(with_('\u{1F389}\uD800.mp4', { fallback: FALLBACK }))
      .toContain("filename*=UTF-8''%F0%9F%8E%89%EF%BF%BD.mp4");
  });

  test('no input in this suite makes it throw', () => {
    const inputs = [
      '\uD800', '\uDFFF', '\uD800\uD800', 'a\uDC00\uD800b', '\u0000', '\r\n', '',
      '   ', '...', '/', '\\', '//', 'C:\\', null, undefined, 42, NaN, {}, [], true,
      'A'.repeat(5000), '\u{1F389}'.repeat(500),
    ];
    // Deliberately not an absolute never-throws claim: this is the established
    // and tested input contract, nothing wider (D8-2V 5E).
    inputs.forEach((input) => {
      expect(() => contentDisposition(input, { fallback: FALLBACK })).not.toThrow();
      expect(() => contentDisposition('ok.mp4', { fallback: input })).not.toThrow();
    });
  });
});

describe('4 — control characters never reach the header', () => {
  const CONTROL_CASES = [
    ['CR and LF', 'a\r\nX-Injected: 1.mp4'],
    ['NUL', 'a\u0000b.mp4'],
    ['a C0 control', 'a\u0007b.mp4'],
    ['DEL', 'a\u007fb.mp4'],
    ['a C1 control', 'a\u0085b.mp4'],
    ['a separator reached through a newline', 'a\n/etc/passwd'],
  ];

  test.each(CONTROL_CASES)('%s is removed', (_name, input) => {
    const value = with_(input, { fallback: FALLBACK });
    expect(value).not.toMatch(/[\r\n\u0000]/); // eslint-disable-line no-control-regex
    expect(value).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/); // eslint-disable-line no-control-regex
  });

  test('a header-injection attempt is one header value, with no second field', () => {
    expect(with_('a\r\nX-Injected: 1.mp4', { fallback: FALLBACK }))
      .toBe('attachment; filename="aX-Injected: 1.mp4"');
  });
});

describe('5 — quotes, backslashes and path separators', () => {
  test('a double quote is removed from the quoted form and encoded in filename*', () => {
    expect(with_('he said "hi".mp4', { fallback: FALLBACK })).toBe(
      'attachment; filename="he said hi.mp4"; '
      + "filename*=UTF-8''he%20said%20%22hi%22.mp4",
    );
  });

  test('a CURLY apostrophe folds in the quoted form and survives in filename*', () => {
    // The two parameters answer different needs, and this name shows both:
    // the quoted form folds U+2019 to a straight ASCII apostrophe, while the
    // extended parameter carries the original character. %27 is NOT expected
    // here -- the real name holds no ASCII apostrophe to encode. The ASCII
    // apostrophe's own RFC 8187 escaping is measured in describe 8.
    const value = with_("Lala\u2019s \u00e9pisode.mp4", { fallback: FALLBACK });

    expect(value).toContain('filename="Lala\'s pisode.mp4"');
    expect(starOf(value)).toContain('%E2%80%99');
    expect(decodeURIComponent(starOf(value))).toBe("Lala\u2019s \u00e9pisode.mp4");
  });

  const SEPARATOR_CASES = [
    ['a POSIX path', '/tmp/secret/ep.mp4'],
    ['a traversal attempt', '/tmp/secret/../ep.mp4'],
    ['a Windows path', 'C:\\Users\\someone\\ep.mp4'],
    ['mixed separators', 'a/b\\c/ep.mp4'],
    ['a trailing separator', 'dir/ep.mp4/'],
    ['separators and controls together', 'dir\\\u0007ep.mp4'],
  ];

  test.each(SEPARATOR_CASES)('%s is reduced to its base name', (_name, input) => {
    expect(with_(input, { fallback: FALLBACK })).toBe('attachment; filename="ep.mp4"');
  });
});

describe('6 — nothing usable in, something safe out', () => {
  const EMPTY_CASES = [['empty', ''], ['whitespace only', '   '], ['a separator only', '/']];

  test.each(EMPTY_CASES)('%s falls back', (_name, input) => {
    expect(with_(input, { fallback: FALLBACK })).toBe('attachment; filename="export-job-1.mp4"');
  });

  test('with nothing to fall back on either, the name is download', () => {
    expect(with_('')).toBe('attachment; filename="download"');
    expect(with_('', { fallback: '' })).toBe('attachment; filename="download"');
  });

  test('a punctuation-only name is not a name', () => {
    expect(with_('!!!.mp4', { fallback: FALLBACK })).toBe('attachment; filename="export-job-1.mp4"');
  });

  test('a punctuation-only fallback is not a fallback either', () => {
    expect(with_('\u65e5\u672c\u8a9e', { fallback: '***' })).toContain('filename="download"');
  });

  const BAD_FALLBACKS = [['null', null], ['undefined', undefined], ['an object', {}], ['an array', []], ['a boolean', true]];

  test.each(BAD_FALLBACKS)('a fallback that is %s is treated as none, not coerced', (_name, fallback) => {
    expect(with_('\u65e5\u672c\u8a9e', { fallback })).toContain('filename="download"');
  });

  test('a finite number is a supported fallback, because a job id can be one', () => {
    expect(with_('\u65e5\u672c\u8a9e.mp4', { fallback: 12345 })).toContain('filename="12345.mp4"');
  });
});

describe('6b — a meaningful Unicode name, and an unusable stem', () => {
  // The distinction D8-2Y §5 draws: ASCII eligibility and "does this name say
  // anything" are different questions. A stem the fallback rejected as unusable
  // must not return through filename*; a stem that is only non-ASCII must.

  const UNUSABLE = [
    ['punctuation only', '!!!.mp4'],
    ['an extension and nothing else', '.mp4'],
    ['controls only', '\u0001\u0002\u007f.mp4'],
    ['the U+FFFD of malformed input only', '\uD800\uDBFF.mp4'],
    ['whitespace only', '   .mp4'],
  ];

  test.each(UNUSABLE)('%s falls back with NO extended parameter', (_label, name) => {
    expect(with_(name, { fallback: FALLBACK })).toBe('attachment; filename="export-job-1.mp4"');
  });

  const MEANINGFUL_NAMES = [
    ['a Unicode-letter stem', '\u65e5\u672c\u8a9e.mp4', '\u65e5\u672c\u8a9e.mp4'],
    ['an emoji-only stem', '\uD83C\uDF89\uD83C\uDF89.mp4', '\uD83C\uDF89\uD83C\uDF89.mp4'],
    ['a digit-only non-ASCII stem', '\u0661\u0662\u0663.mp4', '\u0661\u0662\u0663.mp4'],
  ];

  test.each(MEANINGFUL_NAMES)('%s keeps the real name in filename*', (_label, name, expected) => {
    const value = with_(name, { fallback: FALLBACK });

    expect(quotedOf(value)).toBe('export-job-1.mp4');
    expect(decodeURIComponent(starOf(value))).toBe(expected);
  });

  test('an accented stem keeps its eligible ASCII form, and the real name too', () => {
    // This row does NOT belong in the table above, and that is the point:
    // ASCII normalization leaves 'rsum', which IS an eligible quoted candidate,
    // so the generic fallback is not selected. An eligible ASCII stem takes
    // precedence over the fallback (D8-2Z §1), and the original name still
    // travels in filename*. No transliteration: the accents are simply dropped
    // from the ASCII form, which is the utility's documented normalization.
    const value = with_('r\u00e9sum\u00e9.mp4', { fallback: FALLBACK });

    expect(quotedOf(value)).toBe('rsum.mp4');
    expect(starOf(value)).not.toBeNull();
    expect(decodeURIComponent(starOf(value))).toBe('r\u00e9sum\u00e9.mp4');
    expect(quotedOf(value)).not.toBe(FALLBACK);
  });

  test('punctuation beside real content does not disqualify the name', () => {
    const value = with_('\u00abr\u00e9sum\u00e9\u00bb (final)!.mp4', { fallback: FALLBACK });

    expect(decodeURIComponent(starOf(value))).toBe('\u00abr\u00e9sum\u00e9\u00bb (final)!.mp4');
    expect(quotedOf(value)).toContain('(final)!');
  });

  test('a joined emoji sequence survives whole, joiners and all', () => {
    // ZWJ and a variation selector are formatting characters: they do not make
    // a name meaningful on their own, and they do not disqualify one either.
    const name = '\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67\uFE0F.mp4';
    const value = with_(name, { fallback: FALLBACK });

    expect(decodeURIComponent(starOf(value))).toBe(name);
    expect(quotedOf(value)).toBe('export-job-1.mp4');
  });

  test('a formatting character alone is not meaningful content', () => {
    expect(with_('\u200D\uFE0F.mp4', { fallback: FALLBACK })).toBe('attachment; filename="export-job-1.mp4"');
  });

  test('an ordinary ASCII name is unaffected by the distinction', () => {
    expect(with_('Lala S01E01 final cut.mp4', { fallback: FALLBACK }))
      .toBe('attachment; filename="Lala S01E01 final cut.mp4"');
  });
});

describe('7 — the disposition type', () => {
  test('attachment by default', () => {
    expect(with_('a.mp4', { fallback: FALLBACK }).startsWith('attachment; ')).toBe(true);
  });

  test('inline only on an explicit true', () => {
    expect(with_('a.mp4', { inline: true, fallback: FALLBACK })).toBe('inline; filename="a.mp4"');
    expect(with_('a.mp4', { inline: 'yes', fallback: FALLBACK })).toBe('attachment; filename="a.mp4"');
    expect(with_('a.mp4', { inline: 1, fallback: FALLBACK })).toBe('attachment; filename="a.mp4"');
  });

  test('invalid options are ignored rather than thrown over', () => {
    expect(with_('a.mp4', null)).toBe('attachment; filename="a.mp4"');
    expect(with_('a.mp4', 'nonsense')).toBe('attachment; filename="a.mp4"');
    expect(with_('a.mp4', 7)).toBe('attachment; filename="a.mp4"');
  });
});

describe('8 — RFC 8187 extended encoding', () => {
  test('! is permitted in attr-char and is NOT escaped', () => {
    // The standard permits it; escaping it would also be acceptable, but this
    // records what the utility actually does (D8-2Q 10).
    expect(with_('h\u00e9!.mp4', { fallback: FALLBACK })).toContain("filename*=UTF-8''h%C3%A9!.mp4");
  });

  test("apostrophe, parentheses and asterisk ARE escaped, because they are not attr-char", () => {
    const value = with_("it's (a) *star* \u00e9.mp4", { fallback: FALLBACK });
    const star = value.split("filename*=UTF-8''")[1];
    expect(star).toContain('%27'); // '
    expect(star).toContain('%28'); // (
    expect(star).toContain('%29'); // )
    expect(star).toContain('%2A'); // *
    expect(star).not.toMatch(/[()*']/);
  });

  test('a literal percent is encoded once, not read as an existing escape', () => {
    expect(with_('100%\u00e9.mp4', { fallback: FALLBACK }))
      .toContain("filename*=UTF-8''100%25%C3%A9.mp4");
  });

  test('the extended parameter always declares its charset', () => {
    const value = with_('\u00e9.mp4', { fallback: FALLBACK });
    expect(value).toContain("filename*=UTF-8''");
  });

  test('the quoted parameter is printable US-ASCII, with no quote or backslash', () => {
    const names = ['\u00c9pisode.mp4', '\u65e5\u672c\u8a9e.mp4', 'he said "hi".mp4', 'a\\b.mp4', '\uD800.mp4'];
    names.forEach((name) => {
      const quoted = with_(name, { fallback: FALLBACK }).match(/filename="([^"]*)"/)[1];
      expect(quoted).toMatch(/^[\x20-\x7e]*$/);
      expect(quoted).not.toMatch(/["\\]/);
      expect(quoted.length).toBeGreaterThan(0);
    });
  });
});

const MAX_QUOTED = 180;
const MAX_HEADER_BYTES = 1024;
const bytes = (value) => Buffer.byteLength(value, 'utf8');
const quotedOf = (value) => value.match(/filename="([^"]*)"/)[1];
const starOf = (value) => {
  const found = value.match(/filename\*=UTF-8''(.*)$/);
  return found ? found[1] : null;
};

describe('9 — the bounded length policy', () => {
  // HISTORICAL: until D8-2W there was NO limit at all -- the previous two tests
  // here asserted that a 300-character name went out whole. Those expectations
  // are replaced rather than kept beside these, because they contradict them.
  // The application's chosen limits are 180 characters in the quoted name and
  // 1,024 UTF-8 bytes in the whole value; neither is a claim about what HTTP
  // itself permits.

  test('an ASCII name exactly at the boundary is untouched', () => {
    const name = `${'A'.repeat(176)}.mp4`;            // 180 characters
    expect(name).toHaveLength(MAX_QUOTED);
    expect(with_(name, { fallback: FALLBACK })).toBe(`attachment; filename="${name}"`);
  });

  test('an ASCII name over the boundary is cut to it, keeping its extension', () => {
    const name = `${'A'.repeat(200)}.mp4`;
    const value = with_(name, { fallback: FALLBACK });
    const quoted = quotedOf(value);

    expect(quoted).toHaveLength(MAX_QUOTED);
    expect(quoted.endsWith('.mp4')).toBe(true);
    expect(quoted.startsWith('AAAA')).toBe(true);
    // The real name is still carried for a client that reads filename*.
    expect(starOf(value)).toBe(`${'A'.repeat(200)}.mp4`);
    expect(bytes(value)).toBeLessThanOrEqual(MAX_HEADER_BYTES);
  });

  const LONG_UNICODE = [
    ['accented, two UTF-8 bytes each', '\u00e9', 400],
    ['CJK, three UTF-8 bytes each', '\u65e5', 500],
    ['supplementary, four UTF-8 bytes each', '\u{1F389}', 300],
  ];

  test.each(LONG_UNICODE)('a long %s name fits the byte budget without wasting it', (_label, char, count) => {
    const value = with_(`${char.repeat(count)}.mp4`, { fallback: FALLBACK });

    // Inside the budget…
    expect(bytes(value)).toBeLessThanOrEqual(MAX_HEADER_BYTES);
    // …and close enough to it that it was not cut further than it had to be:
    // one more code point would cost at most twelve characters.
    expect(bytes(value)).toBeGreaterThan(MAX_HEADER_BYTES - 12);
  });

  test.each(LONG_UNICODE)('a long %s name is cut on code-point boundaries only', (_label, char, count) => {
    const star = starOf(with_(`${char.repeat(count)}.mp4`, { fallback: FALLBACK }));

    // Decodes at all -- so no percent sequence was split…
    const decoded = decodeURIComponent(star);
    expect(decoded.endsWith('.mp4')).toBe(true);
    // …and every code point is the whole character, so no surrogate pair was
    // split either: Array.from iterates code points, and half a pair would not
    // equal the character.
    expect(Array.from(decoded.slice(0, -4)).every((point) => point === char)).toBe(true);
    expect(decoded).not.toContain('\uFFFD');
  });

  test('a long mixed Unicode and ASCII name keeps its leading content', () => {
    const name = `Lala ${'\u65e5'.repeat(400)} cut.mp4`;
    const value = with_(name, { fallback: FALLBACK });

    expect(bytes(value)).toBeLessThanOrEqual(MAX_HEADER_BYTES);
    expect(decodeURIComponent(starOf(value)).startsWith('Lala ')).toBe(true);
    // The quoted form is the ASCII of the name, whose two spaces -- left either
    // side of the removed CJK run -- collapse to one, as the utility documents.
    // No whitespace policy changed; only this expectation was wrong (D8-2Y §6).
    expect(quotedOf(value)).toBe('Lala cut.mp4');
    // The Unicode name is carried, NOT replaced by the ASCII fallback…
    expect(quotedOf(value)).not.toBe('export-job-1.mp4');
    // …with its extension and whole code points intact.
    const decoded = decodeURIComponent(starOf(value));
    expect(decoded.endsWith('.mp4')).toBe(true);
    expect(decoded).not.toContain('\uFFFD');
    expect(Array.from(decoded).every((point) => point.length === 1)).toBe(true);
  });

  test('a long supplied fallback is bounded by the same limit', () => {
    const value = with_('\u65e5\u672c\u8a9e', { fallback: `${'x'.repeat(300)}.mp4` });

    expect(quotedOf(value)).toHaveLength(MAX_QUOTED);
    expect(quotedOf(value).endsWith('.mp4')).toBe(true);
  });

  test('a cut that would leave nothing meaningful falls back deterministically', () => {
    // A stem of punctuation only, longer than the budget: cutting it leaves
    // punctuation, which is not a name.
    const value = with_(`${'-'.repeat(300)}.mp4`, { fallback: FALLBACK });

    expect(quotedOf(value)).toBe('export-job-1.mp4');
  });

  test('the extended parameter is well formed, whatever went in', () => {
    const names = [
      `${'\u00e9'.repeat(400)}.mp4`,
      `${'\u{1F389}'.repeat(300)}.mp4`,
      `${'A'.repeat(200)}.mp4`,
      'he said "hi" \u00e9.mp4',
      '100%\u00e9.mp4',
      'bad\uD800name \u00e9.mp4',
    ];
    names.forEach((name) => {
      const star = starOf(with_(name, { fallback: FALLBACK }));
      if (star === null) return;
      // Only attr-char and whole percent escapes: nothing half-encoded.
      expect(star).toMatch(/^(?:[A-Za-z0-9!._~-]|%[0-9A-F]{2})*$/);
      expect(() => decodeURIComponent(star)).not.toThrow();
    });
  });

  test('every value this suite can produce stays inside the byte budget', () => {
    const names = [
      '', '   ', 'a.mp4', `${'A'.repeat(5000)}.mp4`, `${'\u00e9'.repeat(5000)}.mp4`,
      `${'\u{1F389}'.repeat(2000)}.mp4`, `${'\u65e5'.repeat(3000)}`, '\uD800'.repeat(1000),
    ];
    names.forEach((name) => {
      expect(bytes(with_(name, { fallback: FALLBACK }))).toBeLessThanOrEqual(MAX_HEADER_BYTES);
      expect(bytes(with_(name, { fallback: `${'y'.repeat(900)}.mp4` }))).toBeLessThanOrEqual(MAX_HEADER_BYTES);
    });
  });

  test('COMPATIBILITY, recorded: an unusually long name reaches the client shortened', () => {
    // The consequence of the policy, stated as a test so it is not a surprise:
    // a name past the budget arrives cut in BOTH parameters. Nothing stored is
    // changed -- this is the header only.
    const name = `${'\u00e9'.repeat(400)}.mp4`;
    const decoded = decodeURIComponent(starOf(with_(name, { fallback: FALLBACK })));

    expect(decoded.length).toBeLessThan(name.length);
    expect(decoded.endsWith('.mp4')).toBe(true);
  });
});
