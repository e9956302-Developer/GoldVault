'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { ActionButton, ConfirmAction } from './record-actions';
import { VaultWheel } from '@/components/vault-wheel';

// Recovery codes (SB5 + owner 15 Dec 2026): generate 10 single-use
// codes, shown exactly once, with Copy and Download file options so
// they can be saved in one click. Generating again replaces every
// unused code. Shared by every surface that generates codes
// (Authenticator setup, first-login enrollment, re-generate).
// The file/clipboard text is built in the browser from the codes
// already on screen — codes are never sent anywhere new.

const WARNING =
  'Each code is single-use. Keep them private. Generating a new set replaces every unused code.';

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'account';
}

export function RecoveryCodes({ onDone, skipLabel, initialCodes }: {
  /** Continue action (e.g. finish enrollment). Rendered once codes show. */
  onDone?: () => void;
  /** Label for the skip/continue-without-generating action. */
  skipLabel?: string;
  /** Codes already issued by the server (authenticator reset confirm
   *  returns them): shown at once with Copy/Download, and the
   *  generate endpoint is NOT called — generating would replace
   *  these very codes. */
  initialCodes?: string[];
}) {
  const [codes, setCodes] = useState<string[] | null>(initialCodes ?? null);
  const [generatedAt, setGeneratedAt] = useState<Date | null>(initialCodes ? new Date() : null);
  const [company, setCompany] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false); // copied or downloaded
  const [confirmLeave, setConfirmLeave] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);

  // Server-issued codes: fetch the company heading for Copy/Download.
  useEffect(() => {
    if (!initialCodes) return;
    api<{ company?: { name?: string } | null }>('/company/profile')
      .then((p) => setCompany(p.company?.name ?? ''))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function generate() {
    setBusy(true);
    setError('');
    try {
      const res = await api<{ codes: string[] }>('/auth/totp/recovery-codes', { method: 'POST', body: '{}' });
      setCodes(res.codes);
      setGeneratedAt(new Date());
      setSaved(false);
      setCopied(false);
      // Best-effort heading details; codes must show even if this fails
      // (e.g. the TOTP gate refuses profile during enrollment).
      api<{ company?: { name?: string } | null }>('/company/profile')
        .then((p) => setCompany(p.company?.name ?? ''))
        .catch(() => undefined);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function codesText(): string {
    const when = generatedAt ?? new Date();
    const lines = [
      'GoldVault recovery codes',
      ...(company ? [`Company: ${company}`] : []),
      `Generated: ${when.toLocaleString()}`,
      '',
      ...(codes ?? []),
      '',
      WARNING,
    ];
    return lines.join('\n');
  }

  async function copyCodes() {
    const text = codesText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback: select the on-screen list so Ctrl+C copies the codes.
      const node = listRef.current;
      if (node) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      document.execCommand?.('copy');
    }
    setSaved(true);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  }

  async function copyOne(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setSaved(true);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Whole-list Copy remains available.
    }
  }

  function downloadCodes() {
    const when = generatedAt ?? new Date();
    const date = when.toISOString().slice(0, 10);
    const name = `goldvault-recovery-codes-${slug(company || 'account')}-${date}.txt`;
    const blob = new Blob([codesText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaved(true);
  }

  function leave() {
    // Codes on screen but never copied/downloaded: warn once — they
    // are shown exactly once and cannot be seen again.
    if (codes && !saved) {
      setConfirmLeave(true);
      return;
    }
    onDone?.();
  }

  return (
    <div>
      <p className="gv-muted">
        Shown only once — generating a new set replaces the old one.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {!codes && (
        <button className="gv-btn-secondary" type="button" onClick={generate} disabled={busy}>
          {busy ? <><VaultWheel size="sm" /> Generating…</> : 'Generate recovery codes'}
        </button>
      )}
      {codes && (
        <>
          <ul ref={listRef} style={{ columns: 2, fontFamily: 'monospace', fontSize: '1.05rem', lineHeight: 1.9, margin: '0.5rem 0', paddingLeft: '1.25rem' }}>
            {codes.map((c) => (
              <li key={c}>
                <button
                  type="button"
                  title="Copy this code"
                  onClick={() => void copyOne(c)}
                  style={{ font: 'inherit', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit' }}
                >
                  {c}
                </button>
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', margin: '0.5rem 0' }}>
            <ActionButton action="copy" onClick={() => void copyCodes()}>
              {copied ? 'Copied ✓' : 'Copy codes'}
            </ActionButton>
            <ActionButton action="download" onClick={downloadCodes}>
              Download file
            </ActionButton>
          </div>
          <p className="gv-muted" style={{ margin: '0.25rem 0 0.75rem' }}>{WARNING}</p>
          {onDone && (
            <button className="gv-btn" type="button" onClick={leave}>I&apos;ve saved them — continue</button>
          )}
        </>
      )}
      {onDone && skipLabel && (
        <p style={{ marginTop: '1rem' }}>
          <button className="gv-btn-secondary" type="button" onClick={leave}>{skipLabel}</button>
        </p>
      )}
      {confirmLeave && (
        <ConfirmAction
          title="Continue without saving the codes?"
          impact="These recovery codes are shown only once. If you continue without copying or downloading them, they cannot be seen again — you would have to generate a new set."
          confirmLabel="Continue anyway"
          onConfirm={() => {
            setConfirmLeave(false);
            onDone?.();
          }}
          onCancel={() => setConfirmLeave(false)}
        />
      )}
    </div>
  );
}
