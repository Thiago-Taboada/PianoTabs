/** Order page files naturally: score_2.svg before score_10.svg. */
export function sortPages<T extends string | { name: string }>(files: T[]): T[] {
  const name = (f: T) => (typeof f === 'string' ? f : f.name);
  return [...files].sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
}
