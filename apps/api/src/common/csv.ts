// A value that can go into one CSV cell.
export type Cell = string | number | null | undefined;

// esc: make a value safe to put in a CSV file.
function esc(v: Cell): string {
  // Nothing becomes an empty cell.
  if (v === null || v === undefined) return '';
  // Turn the value into text.
  const s = String(v);
  // Quote it if it holds a quote, comma or line break, doubling any quotes.
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** UTF-8 CSV with BOM so Excel opens it with the right encoding. */
export function toCsv(columns: string[], rows: Cell[][]): string {
  // A marker for Excel, then the header and rows, joined with commas and line breaks.
  return '\uFEFF' + [columns, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}

/** Minimal RFC 4180 parser for bank statement imports. */
// parseCsv: split CSV text into rows of cells.
export function parseCsv(text: string): string[][] {
  // Finished rows.
  const rows: string[][] = [];
  // The row being built.
  let row: string[] = [];
  // The cell being built.
  let cell = '';
  // True while inside a quoted cell.
  let quoted = false;
  // Remove the Excel marker if present.
  const s = text.replace(/^\uFEFF/, '');
  // Look at one character at a time.
  for (let i = 0; i < s.length; i++) {
    // The current character.
    const c = s[i];
    // Inside quotes, commas and line breaks are ordinary text.
    if (quoted) {
      // Two quotes in a row mean one real quote.
      if (c === '"' && s[i + 1] === '"') {
        // Keep one.
        cell += '"';
        // Skip the second.
        i++;
        // A single quote ends the quoted part.
      } else if (c === '"') quoted = false;
      // Anything else belongs to the cell.
      else cell += c;
      // A quote outside quotes starts a quoted part.
    } else if (c === '"') quoted = true;
    // A comma ends the cell.
    else if (c === ',') {
      // Save the cell.
      row.push(cell);
      // Start the next one.
      cell = '';
      // A line break ends the row.
    } else if (c === '\n' || c === '\r') {
      // Treat Windows' two-character line break as one.
      if (c === '\r' && s[i + 1] === '\n') i++;
      // Save the last cell.
      row.push(cell);
      // Start afresh.
      cell = '';
      // Keep the row only if it is not blank.
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      // Start the next row.
      row = [];
      // Any other character belongs to the cell.
    } else cell += c;
  }
  // Save the final cell after the last character.
  row.push(cell);
  // Keep the final row if it is not blank.
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  // Return all rows.
  return rows;
}
