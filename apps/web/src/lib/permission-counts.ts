// Permission "x of y" counts (owner bug, 16 Dec 2026: Manager showed
// "25 of 24"). Granted and total MUST derive from the same list: the
// numerator counts only modules present in the denominator list, and
// a right is mapped to its module through that module's page keys —
// never by taking the right's first dotted segment, which invents
// phantom modules (parties.types.* -> "parties", counters.view ->
// "counters") that are not in the granted-module total.

export interface CountableModule {
  module_key: string;
  granted_to_company: boolean;
  pages?: { page_key: string; granted_to_company: boolean }[];
}

// Right prefixes that belong to a module whose key differs.
const RIGHT_PREFIX_MODULE: Record<string, string> = {
  parties: 'party_accounts', // parties.types.*, legacy parties.*
};

/** Modules (from the granted list) that at least one right belongs to. */
export function modulesCoveredCount(rights: string[], modules: CountableModule[]): number {
  const granted = modules.filter((m) => m.granted_to_company);
  const covered = new Set<string>();
  for (const right of rights) {
    if (right === '*') continue;
    const alias = RIGHT_PREFIX_MODULE[right.split('.')[0]];
    for (const m of granted) {
      if (covered.has(m.module_key)) continue;
      const pageKeys = (m.pages ?? []).map((p) => p.page_key);
      if (
        alias === m.module_key
        || right === m.module_key
        || right.startsWith(`${m.module_key}.`)
        || pageKeys.some((pk) => right === pk || right.startsWith(`${pk}.`))
      ) {
        covered.add(m.module_key);
      }
    }
  }
  return covered.size;
}

export function grantedModuleTotal(modules: CountableModule[]): number {
  return modules.filter((m) => m.granted_to_company).length;
}

/** Selected keys that exist in the total list (deduped) — x of y. */
export function selectedWithinTotal(selected: string[], total: string[]): number {
  const totalSet = new Set(total);
  return new Set(selected.filter((k) => totalSet.has(k))).size;
}
