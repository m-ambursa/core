'use client';
import { setAmountsHidden, useAmountsHidden } from '@/lib/amounts';
import { Icon } from './Icon';

/** The eye: hides or shows every money figure on this device. */
export function AmountsButton() {
  const hidden = useAmountsHidden();
  const label = hidden ? 'Show amounts' : 'Hide amounts';
  return (
    <button
      type="button"
      className="icon-btn"
      data-amounts
      onClick={() => setAmountsHidden(!hidden)}
      aria-label={label}
      title={label}
    >
      <Icon name={hidden ? 'eyeOff' : 'eye'} />
    </button>
  );
}

/** Shown where an amount must be seen before going on. */
export function ShowFirst() {
  return (
    <div className="cc-strip" style={{ margin: 0 }}>
      <Icon name="eyeOff" />
      <div className="grow">Amounts are hidden. Show them before you confirm.</div>
      <button type="button" className="btn sm" onClick={() => setAmountsHidden(false)}>
        Show amounts
      </button>
    </div>
  );
}
