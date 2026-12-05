import { type ClipboardEvent, type KeyboardEvent } from 'react';
import { COPY } from './copy';
import { isEmail } from './SignIn';

/** Split pasted or typed text into candidate addresses (commas, semicolons, spaces, new lines, `Name <a@b>`). */
export function splitEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((p) => p.replace(/^<|>$/g, '').trim())
    .filter((p) => p !== '');
}

export interface EmailChipsProps {
  id: string;
  emails: readonly string[];
  onAdd(emails: string[]): void;
  onRemove(email: string): void;
  /** The text not yet turned into a chip (the wizard adds it on Next). */
  pending: string;
  onPending(text: string): void;
  /** Rejected entries to show (not addresses). */
  invalid: readonly string[];
  onInvalid(values: string[]): void;
  describedBy?: string;
}

/**
 * Any number of e-mail addresses as chips: type and press Enter, comma or space; paste a whole list at
 * once; Backspace in the empty field removes the last chip. Entries that are not addresses stay listed
 * as errors and are never added. Enter in the empty field is left to the form (the wizard advances).
 */
export function EmailChips({
  id,
  emails,
  onAdd,
  onRemove,
  pending,
  onPending,
  invalid,
  onInvalid,
  describedBy,
}: EmailChipsProps) {
  const commit = (text: string): boolean => {
    const parts = splitEmails(text);
    if (parts.length === 0) return false;
    const good = parts.filter(isEmail);
    const bad = parts.filter((p) => !isEmail(p));
    if (good.length) onAdd(good);
    onInvalid(bad);
    onPending('');
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (
      (e.key === 'Enter' || e.key === ',' || e.key === ';' || e.key === ' ' || e.key === 'Tab') &&
      pending.trim() !== ''
    ) {
      if (e.key === 'Tab' && !isEmail(pending.trim())) return;
      e.preventDefault();
      e.stopPropagation();
      commit(pending);
    } else if (e.key === 'Backspace' && pending === '' && emails.length > 0) {
      onRemove(emails[emails.length - 1]!);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (splitEmails(text).length > 1 || /[\s,;]/.test(text.trim())) {
      e.preventDefault();
      commit(`${pending} ${text}`);
    }
  };

  return (
    <div className="gp-onb-mails" data-invites="">
      {emails.length > 0 ? (
        <ul aria-label={COPY.inviteCount(emails.length)}>
          {emails.map((email) => (
            <li key={email} className="gp-onb-mail" data-email={email}>
              {email}
              <button type="button" aria-label={COPY.remove(email)} onClick={() => onRemove(email)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <input
        id={id}
        type="text"
        autoComplete="off"
        inputMode="email"
        placeholder={emails.length ? '' : COPY.invitePlaceholder}
        value={pending}
        aria-invalid={invalid.length > 0 || undefined}
        aria-describedby={describedBy}
        data-autofocus=""
        onChange={(e) => {
          onPending(e.target.value);
          if (invalid.length) onInvalid([]);
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => {
          if (pending.trim() !== '' && isEmail(pending.trim())) commit(pending);
        }}
      />
    </div>
  );
}
