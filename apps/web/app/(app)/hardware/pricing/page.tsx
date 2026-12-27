'use client';
import { useEffect, useState } from 'react';
import { post } from '@/lib/api';
import { money, pct } from '@/lib/format';
import { marginTone } from '@/lib/hardware';
import { Page } from '@/components/Page';
import { Card, Chip, ErrorBox } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Mode = 'MANUAL' | 'PERCENT' | 'FIXED';

/** Works out landed cost, selling price, VAT, profit and margin. Nothing is saved. */
export default function PricingPage() {
  const [f, setF] = useState({
    supplierPrice: '40000',
    transport: '2000',
    handling: '',
    other: '',
    mode: 'MANUAL' as Mode,
    markup: '20',
    sellingPrice: '50000',
  });
  const [r, setR] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

  useEffect(() => {
    if (!(Number(f.supplierPrice) >= 0) || f.supplierPrice === '') {
      setR(null);
      return;
    }
    const body: Record<string, unknown> = {
      supplierPrice: Number(f.supplierPrice),
      transport: num(f.transport),
      handling: num(f.handling),
      other: num(f.other),
    };
    if (f.mode === 'MANUAL') body.sellingPrice = num(f.sellingPrice) ?? 0;
    else {
      body.markupType = f.mode;
      body.markupValue = num(f.markup) ?? 0;
    }
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        setR(await post('/hardware/pricing/calculate', body));
        setErr(null);
      } catch (e) {
        setErr((e as Error).message);
      }
      setBusy(false);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });
  const input = (k: keyof typeof f, label: string, hint?: string) => (
    <div className="field">
      <label htmlFor={`c-${k}`}>{label}</label>
      <input
        id={`c-${k}`}
        type="number"
        min={0}
        step="0.01"
        inputMode="decimal"
        className="input num"
        value={f[k]}
        onChange={set(k)}
        placeholder="0"
      />
      {hint && <span className="hint">{hint}</span>}
    </div>
  );

  return (
    <Page
      title="Pricing calculator"
      eyebrow="Hardware"
      sub="Try a price before you set it. All amounts are per unit in naira, before VAT. Nothing here is saved."
    >
      <div className="grid g2">
        <Card title="Costs">
          <div className="form-grid">
            {input('supplierPrice', 'Supplier price')}
            {input('transport', 'Transport')}
            {input('handling', 'Import and handling')}
            {input('other', 'Other procurement costs')}
          </div>
          <div className="eyebrow mt16">Selling price</div>
          <div className="seg mt8" role="group" aria-label="How to set the price">
            {(
              [
                ['MANUAL', 'Enter a price'],
                ['PERCENT', 'Markup %'],
                ['FIXED', 'Markup ₦'],
              ] as [Mode, string][]
            ).map(([v, l]) => (
              <button
                key={v}
                type="button"
                aria-pressed={f.mode === v}
                onClick={() => setF({ ...f, mode: v })}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="form-grid mt8">
            {f.mode === 'MANUAL'
              ? input('sellingPrice', 'Selling price (before VAT)')
              : input(
                  'markup',
                  f.mode === 'PERCENT' ? 'Markup on landed cost (%)' : 'Markup on landed cost (₦)',
                )}
          </div>
        </Card>
        <Card
          title="Result"
          actions={
            r && (
              <Chip tone={marginTone(r.marginPercent, r.minMarginPercent)}>
                {r.marginPercent === null ? 'No margin' : `${pct(r.marginPercent)} margin`}
              </Chip>
            )
          }
        >
          {err ? (
            <ErrorBox message={err} />
          ) : !r ? (
            <p className="muted">Enter a supplier price to start.</p>
          ) : (
            <div aria-live="polite" aria-busy={busy}>
              <dl className="calc-out">
                <dt>Supplier price</dt>
                <dd>{money(r.supplierPrice)}</dd>
                <dt>Transport, handling and other</dt>
                <dd>{money(Number(r.transport) + Number(r.handling) + Number(r.other))}</dd>
                <dt className="total">Landed cost</dt>
                <dd className="total">{money(r.landedCost)}</dd>
                <dt>Selling price (before VAT)</dt>
                <dd>{money(r.sellingPrice)}</dd>
                <dt>VAT ({r.vatRate}%)</dt>
                <dd>{money(r.vatAmount)}</dd>
                <dt className="total">Customer pays</dt>
                <dd className="total">{money(r.priceIncVat)}</dd>
                <dt>Gross profit</dt>
                <dd className={Number(r.grossProfit) < 0 ? 'neg' : undefined}>{money(r.grossProfit)}</dd>
                <dt>Margin (profit ÷ selling price)</dt>
                <dd>{pct(r.marginPercent)}</dd>
                <dt>Markup (profit ÷ landed cost)</dt>
                <dd>{pct(r.markupPercent)}</dd>
              </dl>
              {Number(r.grossProfit) < 0 ? (
                <div className="alert bad mt16" role="status">
                  This sells below cost.
                </div>
              ) : r.belowMinimum ? (
                <div className="alert warn mt16" role="status">
                  <div>
                    Below the {r.minMarginPercent}% minimum margin. Sell at {money(r.priceAtMinMargin)} or
                    more, or record a reason when you set the price.
                  </div>
                </div>
              ) : (
                <p className="small muted mt16">
                  The {r.minMarginPercent}% minimum margin needs at least {money(r.priceAtMinMargin)} before
                  VAT.
                </p>
              )}
            </div>
          )}
        </Card>
      </div>
    </Page>
  );
}
