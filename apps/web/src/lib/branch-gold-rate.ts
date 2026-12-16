'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

// Branch gold rate prefill (owner ruling, 16 Dec 2026).
//
// Every branch transaction form's gold rate field is prefilled with the
// branch's LATEST gold rate (GET /gold-rates/current?branchId=, no date —
// never the document-date-effective rate) and stays editable: typing an
// override marks the field non-pristine and the prefill never overwrites
// it, and an edit document's own rate is never replaced. resetPrefill()
// re-arms the prefill (and refetches the latest rate) for form
// open/reset. When the branch has no rate the field is left blank and
// the form's own required-rate validation reports it.

export interface BranchGoldRateEntry {
  id: string;
  rate: string;
  effective_at: string;
  source: string;
  set_by_name: string | null;
  change?: string | null;
}

/**
 * Rate as a field string. Rates are stored numeric(18,2), so the API
 * returns "33500.00" — the field must hold "33500" (whole rupees),
 * never a formatted decimal that trips whole-number validation
 * (owner bug, 17 Dec 2026). A genuinely fractional stored rate is
 * returned untouched so validation can report it honestly.
 */
export function rateFieldValue(rate: string | number | null | undefined): string {
  if (rate === null || rate === undefined) return '';
  const text = String(rate).trim().replace(/,/g, '');
  const m = /^(-?\d+)(?:\.0+)?$/.exec(text);
  return m ? m[1] : text;
}

// API null (no rate) arrives as {} through the JSON client — only an
// entry with a real positive rate counts; else clear empty state.
export function validBranchGoldRate(
  e: BranchGoldRateEntry | null | undefined,
): BranchGoldRateEntry | null {
  if (!e) return null;
  const n = Number((e as BranchGoldRateEntry).rate);
  return Number.isFinite(n) && n > 0 ? { ...e, rate: rateFieldValue(e.rate) } : null;
}

export interface BranchGoldRatePrefillOptions {
  /** The form's branch (the employee's single assigned branch). */
  branchId: string;
  /** Prefill only while true (form open / gold kind / settle open). */
  enabled?: boolean;
  /** Editing an existing document: its rate is never overwritten. */
  editing?: boolean;
  value: string;
  setValue: (v: string) => void;
  /** Called with the value whenever the prefill writes the field. */
  onPrefill?: (v: string) => void;
}

export interface BranchGoldRatePrefill {
  /** Latest branch rate as a field string, or null when none is set. */
  branchRate: string | null;
  branchRateEntry: BranchGoldRateEntry | null;
  /** True once the latest-rate read for the current branch finished. */
  rateLoaded: boolean;
  /** The field holds a typed rate different from the branch rate. */
  differs: boolean;
  pristine: boolean;
  /** Call from the rate input's onChange: the operator owns the field. */
  markEdited: () => void;
  /** Call on form open/reset: re-arm and refetch the latest rate. */
  resetPrefill: () => void;
}

export function useBranchGoldRatePrefill(
  opts: BranchGoldRatePrefillOptions,
): BranchGoldRatePrefill {
  const { branchId, value } = opts;
  const enabled = opts.enabled ?? true;
  const editing = opts.editing ?? false;

  const [entry, setEntry] = useState<BranchGoldRateEntry | null>(null);
  const [loadedBranchId, setLoadedBranchId] = useState('');
  const [pristine, setPristine] = useState(true);
  const [fetchNonce, setFetchNonce] = useState(0);
  const lastPrefilledRef = useRef<string | null>(null);

  // Latest callbacks without re-running the prefill effect on identity.
  const setValueRef = useRef(opts.setValue);
  setValueRef.current = opts.setValue;
  const onPrefillRef = useRef(opts.onPrefill);
  onPrefillRef.current = opts.onPrefill;

  useEffect(() => {
    if (!enabled || !branchId) return;
    let cancelled = false;
    (async () => {
      try {
        const e = validBranchGoldRate(
          await api<BranchGoldRateEntry | null>(
            `/gold-rates/current?branchId=${encodeURIComponent(branchId)}`,
          ),
        );
        if (!cancelled) { setEntry(e); setLoadedBranchId(branchId); }
      } catch {
        // Best-effort read: no rate loaded, the field stays editable
        // and the form's required-rate validation reports a blank.
        if (!cancelled) { setEntry(null); setLoadedBranchId(branchId); }
      }
    })();
    return () => { cancelled = true; };
  }, [branchId, enabled, fetchNonce]);

  const rateLoaded = !!branchId && loadedBranchId === branchId;
  const branchRate = rateLoaded && entry ? rateFieldValue(entry.rate) : null;

  useEffect(() => {
    if (!enabled || editing || !pristine || !rateLoaded) return;
    if (branchRate !== null) {
      if (value !== branchRate) {
        lastPrefilledRef.current = branchRate;
        setValueRef.current(branchRate);
        onPrefillRef.current?.(branchRate);
      } else {
        lastPrefilledRef.current = branchRate;
      }
    } else if (value !== '' && value === lastPrefilledRef.current) {
      // The branch rate went away (branch change): drop the stale
      // prefill, never a typed value.
      lastPrefilledRef.current = null;
      setValueRef.current('');
      onPrefillRef.current?.('');
    }
  }, [enabled, editing, pristine, rateLoaded, branchRate, value]);

  const markEdited = useCallback(() => { setPristine(false); }, []);
  const resetPrefill = useCallback(() => {
    setPristine(true);
    setFetchNonce((n) => n + 1);
  }, []);

  const typed = value.trim() === '' ? null : Number(value);
  const differs = typed !== null && Number.isFinite(typed) && typed > 0
    && (branchRate === null || Math.abs(typed - Number(branchRate)) > 0.0001);

  return {
    branchRate,
    branchRateEntry: rateLoaded ? entry : null,
    rateLoaded,
    differs,
    pristine,
    markEdited,
    resetPrefill,
  };
}
