'use client';
import { Line } from '@/lib/calc';
import { money } from '@/lib/format';
import { Icon } from './Icon';

// Revenue accounts to choose from.
const ACCOUNTS = [
  ['4010', 'Software'],
  ['4020', 'Cloud & managed'],
  ['4030', 'Consulting'],
];

/** Editable line items, shared by quotations and invoices. */
// The line items table.
export function LinesEditor({
  lines,
  onChange,
  currency,
  amounts,
  withAccount,
}: {
  lines: Line[];
  onChange: (l: Line[]) => void;
  currency: string;
  amounts: number[];
  withAccount?: boolean;
}) {
  // set: change one field of a line.
  const set = (i: number, k: keyof Line, v: string) =>
    onChange(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  // remove: delete a line.
  const remove = (i: number) => onChange(lines.filter((_, j) => j !== i));
  return (
    <div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th style={{ minWidth: 260 }}>Description</th>
              {/* Column headings. */}
              {withAccount && <th>Revenue account</th>}
              <th className="num" style={{ width: 90 }}>
                Qty
              </th>
              <th style={{ width: 90 }}>Unit</th>
              <th className="num" style={{ width: 150 }}>
                Unit price
              </th>
              <th className="num" style={{ width: 140 }}>
                Amount
              </th>
              <th style={{ width: 44 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  {/* Each line: */}
                  <label className="sr-only" htmlFor={`ld${i}`}>
                    Line {i + 1} description
                  </label>
                  {/* description and details, */}
                  <input
                    id={`ld${i}`}
                    className="input"
                    placeholder="What is being delivered"
                    value={l.description}
                    onChange={(e) => set(i, 'description', e.target.value)}
                  />
                  <input
                    className="input mt8 small"
                    placeholder="Details (optional)"
                    aria-label={`Line ${i + 1} details`}
                    value={l.details ?? ''}
                    onChange={(e) => set(i, 'details', e.target.value)}
                  />
                </td>
                {withAccount && (
                  <td>
                    <select
                      // revenue account,
                      className="input"
                      aria-label={`Line ${i + 1} revenue account`}
                      value={l.incomeAccountCode ?? '4010'}
                      onChange={(e) => set(i, 'incomeAccountCode', e.target.value)}
                    >
                      {ACCOUNTS.map(([c, n]) => (
                        <option key={c} value={c}>
                          {c} · {n}
                        </option>
                      ))}
                    </select>
                  </td>
                )}
                <td>
                  <input
                    className="input num"
                    // quantity,
                    inputMode="decimal"
                    aria-label={`Line ${i + 1} quantity`}
                    value={l.quantity}
                    onChange={(e) => set(i, 'quantity', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    className="input"
                    // unit,
                    aria-label={`Line ${i + 1} unit`}
                    placeholder="—"
                    value={l.unit ?? ''}
                    onChange={(e) => set(i, 'unit', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    className="input num"
                    // price,
                    inputMode="decimal"
                    aria-label={`Line ${i + 1} unit price`}
                    value={l.unitPrice}
                    onChange={(e) => set(i, 'unitPrice', e.target.value)}
                  />
                </td>
                <td className="num" style={{ paddingTop: 18 }}>
                  {money(amounts[i] ?? 0, currency)}
                </td>
                {/* amount, */}
                <td>
                  <button
                    type="button"
                    // and remove.
                    className="icon-btn"
                    aria-label={`Remove line ${i + 1}`}
                    onClick={() => remove(i)}
                    disabled={lines.length === 1}
                  >
                    <Icon name="x" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        className="btn sm mt12"
        // Add a line.
        onClick={() =>
          onChange([...lines, { description: '', quantity: '1', unitPrice: '', incomeAccountCode: '4010' }])
        }
      >
        <Icon name="plus" size={14} />
        Add line
      </button>
    </div>
  );
}

export function toApiLines(lines: Line[], withAccount?: boolean) {
  return (
    lines
      .filter((l) => l.description.trim())
      // toApiLines: the lines as the API wants them.
      .map((l) => ({
        description: l.description.trim(),
        // Skip blank ones.
        details: l.details?.trim() || undefined,
        quantity: Number(l.quantity) || 0,
        unit: l.unit?.trim() || undefined,
        unitPrice: Number(l.unitPrice) || 0,
        ...(withAccount ? { incomeAccountCode: l.incomeAccountCode ?? '4010' } : {}),
      }))
  );
}
