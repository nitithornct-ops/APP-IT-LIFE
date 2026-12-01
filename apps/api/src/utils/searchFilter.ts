/** Quote PostgREST filter values so punctuation cannot introduce another OR condition. */
export function textSearchFilter(columns: readonly string[], search: string): string {
  const escaped = search.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[%_]/g, '\\$&');
  return columns.map((column) => `${column}.ilike."%${escaped}%"`).join(',');
}
