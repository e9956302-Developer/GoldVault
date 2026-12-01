import { ForbiddenException } from '@nestjs/common';
import { AuthedUser } from './auth.types';

/** Access = company grant INTERSECT role right (build rule 7). '*' = all rights
 *  within the user's own company scope (RLS still applies underneath). */
export function hasRight(user: AuthedUser, right: string): boolean {
  return user.rights.includes('*') || user.rights.includes(right);
}
export function requireRight(user: AuthedUser, right: string): void {
  if (!hasRight(user, right)) throw new ForbiddenException(`Missing right: ${right}`);
}
