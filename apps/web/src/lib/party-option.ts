// Party ID in dropdowns (owner, 24 Dec 2026): every party search
// dropdown shows "P-0001 - Name - Mobile" and matches typing the ID
// (P-0001, p-1 or 1), the name, or the mobile. One shared helper so
// no dropdown can drift back to name-only.
export interface PartyOptionSource {
  id: string;
  party_code?: string | null;
  name: string;
  mobile?: string | null;
}

export function partyLabel(p: PartyOptionSource): string {
  return [p.party_code, p.name, p.mobile].filter(Boolean).join(' - ');
}

export function partyOption(p: PartyOptionSource): { id: string; label: string; searchText: string } {
  const code = p.party_code ?? '';
  const bare = code.replace(/^P-0*/i, '');
  return {
    id: p.id,
    label: partyLabel(p),
    searchText: `${code} ${bare} ${p.name} ${p.mobile ?? ''}`,
  };
}
