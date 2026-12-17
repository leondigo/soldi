// Decoding bank CSV bytes to text.
//
// This is the FIRST half of a row's identity: `import_hash` is built from the
// verbatim record text, and the record text is whatever this file produced. A
// profile's encoding is therefore frozen once it has imported rows — see
// migrations/0015_import_profiles.sql.
//
// Decoding is done by hand rather than through TextDecoder for everything but
// UTF-8, because the Workers runtime is not guaranteed to carry the full WHATWG
// encoding set, and a decoder that silently isn't there would garble every
// umlaut in a German export. windows-1252 is 256 explicit code points; there is
// nothing to be gained by depending on the platform for it.

export const ENCODINGS = ['utf-8', 'windows-1252', 'iso-8859-1', 'utf-16le', 'utf-16be'] as const;
export type Encoding = (typeof ENCODINGS)[number];

export function isEncoding(s: unknown): s is Encoding {
  return typeof s === 'string' && (ENCODINGS as readonly string[]).includes(s);
}

// windows-1252 differs from latin-1 only in 0x80–0x9F, where latin-1 has unused
// control codes and 1252 has the punctuation German/French exports actually use
// (curly quotes, en dash, €). 0xFFFD marks the five genuinely unassigned slots.
const CP1252_HIGH = [
  0x20ac, 0xfffd, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0xfffd, 0x017d, 0xfffd,
  0xfffd, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0xfffd, 0x017e, 0x0178,
];

function decodeSingleByte(bytes: Uint8Array, cp1252: boolean): string {
  let out = '';
  // Chunked so a large export cannot blow the argument limit of fromCharCode.
  const chunk: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    chunk.push(cp1252 && b >= 0x80 && b <= 0x9f ? CP1252_HIGH[b - 0x80]! : b);
    if (chunk.length === 8192) {
      out += String.fromCharCode(...chunk);
      chunk.length = 0;
    }
  }
  if (chunk.length) out += String.fromCharCode(...chunk);
  return out;
}

function decodeUtf16(bytes: Uint8Array, littleEndian: boolean): string {
  let out = '';
  const chunk: number[] = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const a = bytes[i]!;
    const b = bytes[i + 1]!;
    chunk.push(littleEndian ? a | (b << 8) : (a << 8) | b);
    if (chunk.length === 8192) {
      out += String.fromCharCode(...chunk);
      chunk.length = 0;
    }
  }
  if (chunk.length) out += String.fromCharCode(...chunk);
  return out;
}

/** Strip a leading BOM for the given encoding, if present. */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Decode bytes under an explicit encoding. Never throws. */
export function decodeBytes(bytes: Uint8Array, encoding: Encoding): string {
  switch (encoding) {
    case 'utf-8':
      return stripBom(new TextDecoder('utf-8').decode(bytes));
    case 'windows-1252':
      return stripBom(decodeSingleByte(bytes, true));
    case 'iso-8859-1':
      return stripBom(decodeSingleByte(bytes, false));
    case 'utf-16le':
      return stripBom(decodeUtf16(bytes, true));
    case 'utf-16be':
      return stripBom(decodeUtf16(bytes, false));
  }
}

/** Is this a well-formed UTF-8 byte sequence? (strict — no replacement chars) */
function isValidUtf8(bytes: Uint8Array): boolean {
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i]!;
    let need: number;
    let min: number;
    let cp: number;
    if (b < 0x80) { i++; continue; }
    else if (b >= 0xc2 && b <= 0xdf) { need = 1; cp = b & 0x1f; min = 0x80; }
    else if (b >= 0xe0 && b <= 0xef) { need = 2; cp = b & 0x0f; min = 0x800; }
    else if (b >= 0xf0 && b <= 0xf4) { need = 3; cp = b & 0x07; min = 0x10000; }
    else return false;
    if (i + need >= bytes.length) return false;
    for (let k = 1; k <= need; k++) {
      const c = bytes[i + k]!;
      if (c < 0x80 || c > 0xbf) return false;
      cp = (cp << 6) | (c & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return false;
    i += need + 1;
  }
  return true;
}

/**
 * Best guess at a file's encoding.
 *
 * BOM wins outright. Otherwise: valid UTF-8 is UTF-8 (a German export that
 * decodes cleanly as UTF-8 essentially never is 1252 — the multi-byte
 * sequences would have to be accidental), and anything else is windows-1252,
 * which is the superset guess that cannot fail: every byte maps to something.
 * Pure ASCII answers 'utf-8', and for pure ASCII every candidate agrees.
 */
export function sniffEncoding(bytes: Uint8Array): Encoding {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  // A UTF-16 file without a BOM still gives itself away: half its bytes are NUL.
  const scan = Math.min(bytes.length, 4096);
  let nulEven = 0;
  let nulOdd = 0;
  for (let i = 0; i < scan; i++) {
    if (bytes[i] === 0) (i % 2 === 0 ? nulEven++ : nulOdd++);
  }
  if (nulEven > scan / 4) return 'utf-16be';
  if (nulOdd > scan / 4) return 'utf-16le';
  return isValidUtf8(bytes) ? 'utf-8' : 'windows-1252';
}
