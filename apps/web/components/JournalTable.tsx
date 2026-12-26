import { money, n } from '@/lib/format';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The debit and credit lines of one journal. */
export function JournalTable({ entry }: { entry: any }) {
  const dr = entry.lines.reduce((a: number, l: any) => a + n(l.debit), 0);
  const cr = entry.lines.reduce((a: number, l: any) => a + n(l.credit), 0);
  const sorted = [...entry.lines].sort((a: any, b: any) => n(b.debit) - n(a.debit));
  return (
    <div className="table-wrap">
      <table className="t compact">
        <thead>
          <tr>
            <th>Account</th>
            <th>Description</th>
            <th className="num">Debit</th>
            <th className="num">Credit</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((l: any) => (
            <tr key={l.id}>
              <td>
                <span className="mono">{l.account.code}</span> {l.account.name}
              </td>
              <td className="small muted">
                {l.description}
                {l.currency !== 'NGN' && (
                  <>
                    {' '}
                    · {money(l.amountFx, l.currency)} @ {n(l.fxRate).toLocaleString('en-GB')}
                  </>
                )}
              </td>
              <td className="num">{n(l.debit) ? money(l.debit) : ''}</td>
              <td className="num">{n(l.credit) ? money(l.credit) : ''}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Total</td>
            <td className="num">{money(dr)}</td>
            <td className="num">{money(cr)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
