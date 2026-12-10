/**
 * Lowercased words without diacritics, cut to a stem-like prefix, so Polish
 * inflected forms ("maszyna", "maszyny", "maszynę") compare equal. Words
 * shorter than three letters ("do", "w", "na") are left out.
 */
export function wordStems(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ł/g, "l")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3)
    .map((word) => word.slice(0, 4));
}
