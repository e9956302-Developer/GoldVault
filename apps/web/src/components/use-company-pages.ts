'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

// Page-level plan grants (owner, 9 Dec 2026): bundle pages (HR, Reports,
// CRM, Products, Workshop, Sales) show only the sections the company's
// plan grants. The grant state comes from GET /modules, whose modules
// carry their pages with granted_to_company already resolved server-side
// (a company with no page rows is grandfathered — everything granted).
// One fetch per app session: the result is cached at module level and
// shared by every page that asks.

interface ModuleWithPages {
  module_key: string;
  pages?: { page_key: string; display_name: string; granted_to_company: boolean }[];
}

let cache: Promise<Set<string>> | null = null;

function loadGrantedPages(): Promise<Set<string>> {
  if (!cache) {
    cache = api<ModuleWithPages[]>('/modules')
      .then((modules) => {
        const granted = new Set<string>();
        for (const mod of modules) {
          for (const page of mod.pages ?? []) {
            if (page.granted_to_company) granted.add(page.page_key);
          }
        }
        return granted;
      })
      .catch(() => new Set<string>());
  }
  return cache;
}

export function useCompanyPages(): { ready: boolean; grantedPages: Set<string> } {
  const [state, setState] = useState<{ ready: boolean; grantedPages: Set<string> }>({
    ready: false,
    grantedPages: new Set<string>(),
  });
  useEffect(() => {
    let alive = true;
    loadGrantedPages().then((grantedPages) => {
      if (alive) setState({ ready: true, grantedPages });
    });
    return () => { alive = false; };
  }, []);
  return state;
}

/** Render gate for one section: show it only once the grant state is
 *  known and the page is granted. */
export function sectionVisible(state: { ready: boolean; grantedPages: Set<string> }, pageKey: string): boolean {
  return state.ready && state.grantedPages.has(pageKey);
}
