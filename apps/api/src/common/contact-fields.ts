import { BadRequestException } from '@nestjs/common';

/**
 * Company/branch contact fields (migration 0060, owner 16 Dec 2026):
 * address / phone / email (+ website on companies), shown in the
 * professional print/export header. All optional; blank input clears
 * the field (stored NULL, omitted from headers — never a blank label).
 * Length caps mirror the migration CHECKs. One normaliser for every
 * write path (Company Admin branch edit, SaaS Admin branch create/edit,
 * company create/edit) so the rules cannot drift.
 */
export type ContactKind = 'address' | 'phone' | 'email' | 'website';

export const CONTACT_MAX_LENGTH: Record<ContactKind, number> = {
  address: 500,
  phone: 40,
  email: 254,
  website: 300,
};

const LABEL: Record<ContactKind, string> = {
  address: 'Address',
  phone: 'Phone',
  email: 'Email',
  website: 'Website',
};

/**
 * Normalise one supplied contact value: null/blank -> null (clear),
 * otherwise trimmed + validated. Callers only invoke this when the
 * field was actually supplied (undefined = leave unchanged).
 */
export function normalizeContactField(
  kind: ContactKind,
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new BadRequestException(`${LABEL[kind]} must be text`);
  }
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (trimmed.length > CONTACT_MAX_LENGTH[kind]) {
    throw new BadRequestException(
      `${LABEL[kind]} must be at most ${CONTACT_MAX_LENGTH[kind]} characters`,
    );
  }
  if (kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    throw new BadRequestException('Email is not a valid email address');
  }
  if (kind === 'phone' && !/^[+()\-.\s\d]+$/.test(trimmed)) {
    throw new BadRequestException('Phone may contain only digits, spaces and + ( ) - .');
  }
  if (kind === 'website' && !/^[^\s]+\.[^\s]+$/.test(trimmed)) {
    throw new BadRequestException('Website is not a valid web address');
  }
  return trimmed;
}

/**
 * Pick the supplied contact fields out of a DTO into a column-keyed
 * update map (undefined = not supplied, left out). `kinds` limits which
 * fields the caller accepts (branches have no website).
 */
export function contactUpdates(
  dto: Partial<Record<ContactKind, string | null | undefined>>,
  kinds: ContactKind[],
): Partial<Record<ContactKind, string | null>> {
  const out: Partial<Record<ContactKind, string | null>> = {};
  for (const kind of kinds) {
    if (dto[kind] !== undefined) out[kind] = normalizeContactField(kind, dto[kind]);
  }
  return out;
}
