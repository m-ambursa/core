'use client';
import { InputHTMLAttributes, KeyboardEvent, useState } from 'react';
import { Icon } from './Icon';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { id: string };

/** Password field with a show/hide button and a Caps Lock warning. */
// The field.
export function PasswordInput({ id, className, onKeyUp, onKeyDown, onBlur, ...rest }: Props) {
  // Showing the text.
  const [shown, setShown] = useState(false);
  // Caps Lock on.
  const [caps, setCaps] = useState(false);
  // readCaps: check Caps Lock on each key.
  const readCaps = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.('CapsLock') ?? false);
  return (
    <>
      <div className="pw">
        {/* The box. */}
        <input
          {...rest}
          id={id}
          type={shown ? 'text' : 'password'}
          className={className ?? 'input'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={caps ? `${id}-caps` : rest['aria-describedby']}
          onKeyUp={(e) => {
            readCaps(e);
            onKeyUp?.(e);
          }}
          onKeyDown={(e) => {
            readCaps(e);
            onKeyDown?.(e);
          }}
          onBlur={(e) => {
            setCaps(false);
            onBlur?.(e);
          }}
        />
        {/* The eye button. */}
        <button
          type="button"
          className="pw-toggle"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          aria-controls={id}
        >
          <Icon name={shown ? 'eyeOff' : 'eye'} />
        </button>
      </div>
      {/* The warning. */}
      {caps && (
        <span id={`${id}-caps`} className="caps" role="status">
          <Icon name="alert" size={12} />
          Caps Lock is on
        </span>
      )}
    </>
  );
}
