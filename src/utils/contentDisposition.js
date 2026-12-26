/**
 * One Content-Disposition header value, built so that a file name nobody in
 * this repository produced cannot break the response (D8-2U/D8-2V, Evoni,
 * 2026-12-24).
 *
 *   contentDisposition(fileName, { inline = false, fallback })
 *
 * The quoted `filename` parameter is printable US-ASCII only (0x20-0x7E, with
 * " and \ removed), so every client can read it. `filename*` carries the real
 * name as RFC 8187 `UTF-8''...` for every client that reads it, and is only
 * added when it would say something the quoted form cannot (RFC 6266  4.1).
 *
 * Pure and deterministic: no storage, queue, model, auth, provider client or
 * environment read, and no dependency.
 *
 * What happens to what:
 *   lone surrogates    replaced with U+FFFD, so the real name survives around
 *                      them instead of the whole parameter being dropped
 *   C0, DEL, C1        removed before anything else -- CR, LF and NUL are
 *                      header injection, not file name content
 *   path separators    both / and \, by splitting; the last non-empty segment
 *                      wins, so a trailing separator cannot empty the name
 *   quotes             " is removed (it would end the quoted string); ' is
 *                      kept there and percent-encoded in filename*
 *   backslash          removed from the quoted form for the same reason
 *   percent            encoded as %25 in filename*, which decodes back to a
 *                      literal % -- an existing escape is not re-read as one
 *   whitespace         runs collapse to one space, then trimmed
 *   punctuation        KEPT. Only a small documented set is folded to ASCII
 *                      (dashes, curly quotes, ellipsis, exotic spaces); the
 *                      rest of a legitimate name is not rewritten
 *   length             bounded (D8-2W 5): at most MAX_QUOTED characters in the
 *                      quoted name and MAX_HEADER_BYTES in the whole value,
 *                      measured in UTF-8 bytes of the finished header. A name
 *                      longer than that is cut on a code-point boundary, never
 *                      inside a surrogate pair or a percent escape, and keeps
 *                      its extension
 *
 * These two limits are THIS APPLICATION'S defensive choice. They are not a
 * claim about any universal HTTP header limit, and they are not a repository
 * -wide file name policy: nothing else reads them.
 */

// C0 controls, DEL and C1 controls.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g; // eslint-disable-line no-control-regex
// A high surrogate with no low after it, or a low with no high before it.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
// NOT RFC 8187 attr-char, and so percent-escaped on top of encodeURIComponent.
// `!` IS attr-char and is deliberately absent from this set.
const NON_ATTR_CHAR = /[\x00-\x20"'()*,/:;<=>?@[\\\]{}\x7f]/g; // eslint-disable-line no-control-regex
const NOT_PRINTABLE_ASCII = /[^\x20-\x7e]/g; // eslint-disable-line no-control-regex
const QUOTED_UNSAFE = /["\\]/g;
const SAFE_EXT = /^[A-Za-z0-9]{1,8}$/;
const MEANINGFUL = /[A-Za-z0-9]/;
// A SECOND, DIFFERENT QUESTION (D8-2Y §5). MEANINGFUL above asks whether an
// ASCII candidate can serve as the quoted name -- it is deliberately narrow,
// because that parameter must be printable US-ASCII. This one asks whether the
// ORIGINAL name says anything at all, in any script: a letter, a digit or a
// symbol, emoji included. The two must stay apart, or a name whose whole stem
// is non-ASCII would be judged unusable merely because ASCII cannot carry it.
//
//   a meaningful Unicode name   has at least one letter, number or symbol in
//                               its stem, so there is something worth telling
//                               the client even when ASCII cannot say it:
//                               日本語.mp4, résumé.mp4, 🎉.mp4
//   an unusable stem            has none: empty, whitespace, an extension and
//                               nothing else, punctuation alone, or only the
//                               U+FFFD left behind by malformed input
//
// Punctuation, whitespace, formatting characters and U+FFFD do not count on
// their own, but they never disqualify a name that also carries real content,
// so combining marks, variation selectors and emoji joiners are all safe here.
// No script or language is named: the Unicode categories decide.
const MEANINGFUL_TEXT = /[\p{L}\p{N}\p{S}]/u;
const REPLACEMENT = /\uFFFD/g;

// The bounded policy (D8-2W §5). A supplementary code point can take four
// UTF-8 bytes and so twelve characters once percent-encoded, which is why the
// budget below is measured in bytes of the finished value and not in
// JavaScript string length.
const MAX_QUOTED = 180;
const MAX_HEADER_BYTES = 1024;

// The only rewriting done, and only for the ASCII form: these have obvious
// ASCII equivalents, and dropping them instead would mangle ordinary names.
const FOLD = [
  [/[\u2010-\u2015\u2212\u2043]/g, '-'],            // hyphens, en/em dashes, minus
  [/[\u2018\u2019\u201A\u201B\u2032]/g, "'"],       // single curly quotes, prime
  [/[\u201C\u201D\u201E\u201F\u2033]/g, ''],        // double curly quotes: no " here
  [/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' '], // exotic spaces
  [/\u2026/g, '...'],                                // ellipsis
];

const pct = (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;

/**
 * The supported input contract: a string, or a finite number (a job id may be
 * one). Anything else -- null, undefined, an object, a symbol, NaN -- is an
 * empty name, not a coerced one. No unrestricted String(value).
 */
const text = (value) => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
};

/** The last non-empty path segment, from either separator. No greedy regex. */
const baseName = (value) => {
  const parts = value.split(/[\\/]/);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i].trim();
    if (part) return part;
  }
  return '';
};

/** Safety normalization FIRST, then the base name. */
const clean = (value) => baseName(text(value).replace(LONE_SURROGATE, '\uFFFD').replace(CONTROLS, ''));

/**
 * Stem and extension. A name that is nothing but an extension ('.mp4', from
 * stripping the non-ASCII out of a Unicode-only name) has an EMPTY stem, so it
 * cannot pass for a meaningful file name.
 */
const splitExt = (name) => {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return { stem: name, ext: '' };
  return { stem: name.slice(0, dot), ext: name.slice(dot + 1) };
};

/** The printable-US-ASCII form of a cleaned name, safe inside a quoted string. */
/** Whether the normalized name carries content worth sending as filename*. */
const saysSomething = (name) => MEANINGFUL_TEXT.test(splitExt(name).stem.replace(REPLACEMENT, ''));

const asciiOf = (name) => {
  let out = name;
  for (const [pattern, replacement] of FOLD) out = out.replace(pattern, replacement);
  return out
    .replace(NOT_PRINTABLE_ASCII, '')
    .replace(QUOTED_UNSAFE, '')
    .replace(/\s+/g, ' ')
    .trim();
};

/** The finished header value, so its real length can be measured. */
const headerValue = (type, quoted, star) => (star
  ? `${type}; filename="${quoted}"; filename*=${star}`
  : `${type}; filename="${quoted}"`);

/**
 * The quoted name, cut to MAX_QUOTED characters if it has to be: the stem
 * loses the characters, the extension is kept, and if nothing meaningful
 * survives the cut the deterministic fallback takes over.
 */
const boundQuoted = (value) => {
  if (value.length <= MAX_QUOTED) return value;
  const { stem, ext } = splitExt(value);
  const suffix = SAFE_EXT.test(ext) ? `.${ext}` : '';
  const room = MAX_QUOTED - suffix.length;
  const cut = (room > 0 ? stem.slice(0, room) : '').trimEnd();
  const out = `${cut}${suffix}`;
  return MEANINGFUL.test(splitExt(out).stem) ? out : `download${suffix}`;
};

/** The real name as RFC 8187, or null if it cannot be encoded at all. */
const extended = (name) => {
  try {
    // Lone surrogates were replaced above, which is what would make
    // encodeURIComponent throw; the catch is a last resort, not the plan.
    return `UTF-8''${encodeURIComponent(name).replace(NON_ATTR_CHAR, pct)}`;
  } catch (err) {
    return null;
  }
};

/**
 * The extended parameter for a name that fits the byte budget beside its
 * quoted companion. Built from the NORMALIZED NAME, never by cutting an
 * already-encoded string: the stem is shortened a code point at a time (binary
 * search, so a long name costs about a dozen tries), so a surrogate pair and a
 * percent escape are each either wholly in or wholly out. null when not even
 * the extension fits, and the value then carries the quoted name alone.
 */
const fitExtended = (type, quoted, name) => {
  const whole = extended(name);
  if (!whole) return null;
  if (Buffer.byteLength(headerValue(type, quoted, whole), 'utf8') <= MAX_HEADER_BYTES) return whole;

  const { stem, ext } = splitExt(name);
  const points = Array.from(stem);
  const suffix = ext ? `.${ext}` : '';
  let low = 0;
  let high = points.length;
  let best = null;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = points.slice(0, middle).join('') + suffix;
    const star = candidate ? extended(candidate) : null;
    if (star && Buffer.byteLength(headerValue(type, quoted, star), 'utf8') <= MAX_HEADER_BYTES) {
      best = star;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
};

/**
 * @param {string|number} fileName  the name as recorded, whatever it holds
 * @param {{inline?: boolean, fallback?: string|number}} [options]
 * @returns {string} a complete Content-Disposition value
 */
function contentDisposition(fileName, options) {
  const opts = options !== null && typeof options === 'object' ? options : {};
  const type = opts.inline === true ? 'inline' : 'attachment';

  const name = clean(fileName);
  const ascii = asciiOf(name);
  const originalExt = asciiOf(splitExt(name).ext);

  // The first candidate whose STEM says something in ASCII. An extension on
  // its own does not count (D8-2V 5D).
  const candidates = [ascii, asciiOf(clean(opts.fallback)), 'download'];
  let quoted = candidates.find((candidate) => MEANINGFUL.test(splitExt(candidate).stem)) || 'download';

  // A fallback that carries no extension keeps the real one, when that is safe.
  if (!splitExt(quoted).ext && SAFE_EXT.test(originalExt)) quoted = `${quoted}.${originalExt}`;
  // The same limit applies whether the name came from the job or the fallback.
  quoted = boundQuoted(quoted);

  // Only when the quoted form cannot say what the real name says -- AND the
  // real name says something. A stem the fallback already rejected as unusable
  // must not come back through filename* (D8-2Y §5): the two parameters make
  // the same decision, by the measure each one can apply.
  const star = saysSomething(name) && name !== quoted ? fitExtended(type, quoted, name) : null;

  return headerValue(type, quoted, star);
}

module.exports = { contentDisposition };
