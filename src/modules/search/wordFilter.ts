/**
 * The fields that narrow a list while typing (gallery, Mesh, pickers): every
 * word must occur, whatever its case and its accents, so `muller hafen`
 * finds "Müller am Hafen".
 */

/** Lower case without accents, for comparing. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

/** Whether one of the texts of an entry, taken together, holds every word of `query`. */
export function wordFilter(query: string): (...texts: readonly string[]) => boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return () => true;
  }
  return (...texts) => {
    const text = fold(texts.join('\n'));
    return words.every((word) => text.includes(word));
  };
}
