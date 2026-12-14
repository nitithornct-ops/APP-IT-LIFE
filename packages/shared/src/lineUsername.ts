/** First English name plus the first letter of the surname, matching profile username rules. */
export function lineUsernameBase(firstName: string, lastName: string): string {
  const first = firstName.toLowerCase().replace(/[^a-z]/g, '').slice(0, 30);
  const initial = lastName.toLowerCase().replace(/[^a-z]/g, '').slice(0, 1);
  return first && initial ? `${first}.${initial}` : '';
}
