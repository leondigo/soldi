// Minimal RFC-4180 CSV parser. Handles quoted fields, embedded delimiters/
// newlines, and "" escaped quotes. Boring and inspectable — no dependency.
// Adapters decode bytes to text first, then call this.
//
// Records carry their VERBATIM source text alongside the parsed cells, because
// that text — not the parsed fields — is what `import_hash` is built from. See
// src/import/dedupe.ts for why. `raw` is the exact slice of the file the record
// occupies (a quoted field may legally span several physical lines, so a record
// is not always one line), with the BOM and the record separator stripped and
// nothing else normalized.

export type CsvRecord = {
  cells: string[];
  /** verbatim source text of this record, exactly as it appeared in the file */
  raw: string;
};

/**
 * Parse CSV text into records of cells + their verbatim source text.
 *
 * `delimiter` and `quote` are part of a profile's DIALECT: they decide where a
 * record ends, and therefore what its verbatim text — and so its dedupe hash —
 * is. Changing either after rows exist re-keys them. See migration 0015.
 */
export function parseCsvRecords(text: string, delimiter = ',', quote = '"'): CsvRecord[] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const records: CsvRecord[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let sawAny = false; // did the current record have any content (to emit a trailing one)?
  let start = 0;      // offset in `text` where the current record begins

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === quote) {
        if (text[i + 1] === quote) { field += quote; i++; } // escaped quote
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === quote) { inQuotes = true; sawAny = true; continue; }
    if (ch === delimiter) { row.push(field); field = ''; sawAny = true; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') {
      row.push(field);
      // `raw` ends before the newline; a trailing \r is excluded so the same
      // record hashes identically whether the file uses CRLF or LF endings.
      records.push({ cells: row, raw: text.slice(start, i).replace(/\r$/, '') });
      row = []; field = ''; sawAny = false;
      start = i + 1;
      continue;
    }
    field += ch;
    sawAny = true;
  }
  // Flush a final record that lacked a trailing newline.
  if (sawAny || field !== '') {
    row.push(field);
    records.push({ cells: row, raw: text.slice(start).replace(/\r$/, '') });
  }
  return records;
}

/** Parse CSV text into rows of string cells, discarding the source text. */
export function parseCsv(text: string, delimiter = ',', quote = '"'): string[][] {
  return parseCsvRecords(text, delimiter, quote).map((r) => r.cells);
}
