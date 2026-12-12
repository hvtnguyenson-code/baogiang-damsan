/** Exact identity: name, username or existing personnel code. No fuzzy guessing. */
export function normalizeProgrammeTeacherIdentifier(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function matchesProgrammeTeacherIdentifier(
  user: { username?: string; profile: { displayName: string; staffCode: string | null } | null },
  identifier: string,
): boolean {
  const normalized = normalizeProgrammeTeacherIdentifier(identifier);
  return Boolean(normalized && user.profile && [user.profile.displayName, user.username, user.profile.staffCode]
    .some(value => value && normalizeProgrammeTeacherIdentifier(value) === normalized));
}
