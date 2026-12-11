'use client';

// Suggested codes (owner, 11 Dec 2026): every code field arrives
// pre-filled with a suggested code derived from the name as typed —
// the user edits it only if they want a different one. The suggestion
// keeps updating while the name is typed ONLY until the user edits the
// code field themselves; after that it is theirs and never overwritten.
// The suggested value is a real value in the field, not placeholder
// text. Uniqueness within the field's scope is handled by appending
// the next free sequence (MAIN, MAIN-2, … / GJ, GJ2, …).
import { useEffect, useRef, useState } from 'react';

export type SuggestedCodeStyle = 'word' | 'initials';

function wordsOf(name: string): string[] {
  return name
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length > 0);
}

/** Base suggestion from a name, before the uniqueness sequence. */
export function suggestCodeBase(name: string, style: SuggestedCodeStyle): string {
  const words = wordsOf(name);
  if (words.length === 0) return '';
  if (style === 'initials') {
    // "Gujrat Jewellers" -> GJ; a one-word name takes its first two
    // letters ("GoldVault" -> GO).
    if (words.length === 1) return words[0].slice(0, 2);
    return words.slice(0, 4).map((w) => w[0]).join('');
  }
  // "Main Branch" -> MAIN; "Saddar Branch" -> SADDAR.
  return words[0].slice(0, 12);
}

/** Suggested code for a name, unique against the taken codes in scope. */
export function suggestCode(name: string, taken: Iterable<string>, style: SuggestedCodeStyle): string {
  const base = suggestCodeBase(name, style);
  if (!base) return '';
  const takenSet = new Set(Array.from(taken, (c) => c.trim().toUpperCase()));
  if (!takenSet.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = style === 'initials' ? `${base}${n}` : `${base}-${n}`;
    if (!takenSet.has(candidate)) return candidate;
  }
}

/**
 * Code-field state with a live suggestion: `code` follows
 * suggestCode(name, taken, style) until `setCode` is called by the
 * user typing in the field; `resetCode` re-arms the suggestion (after
 * a save clears the form). `codeTaken` reports a manual entry that
 * collides with the scope, for the conflict hint.
 */
export function useSuggestedCode(name: string, taken: Iterable<string>, style: SuggestedCodeStyle) {
  const [code, setCodeState] = useState('');
  const touchedRef = useRef(false);
  const takenKey = Array.from(taken).join('\u0000');

  useEffect(() => {
    if (touchedRef.current) return;
    setCodeState(suggestCode(name, takenKey ? takenKey.split('\u0000') : [], style));
    // takenKey is the serialised taken list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, takenKey, style]);

  const takenSet = new Set((takenKey ? takenKey.split('\u0000') : []).map((c) => c.trim().toUpperCase()));
  return {
    code,
    setCode: (value: string) => {
      touchedRef.current = true;
      setCodeState(value);
    },
    resetCode: () => {
      touchedRef.current = false;
      setCodeState('');
    },
    codeTaken: code.trim() !== '' && takenSet.has(code.trim().toUpperCase()),
  };
}
