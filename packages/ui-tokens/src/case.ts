/** Converts a camelCase token key to kebab-case, e.g. `surfaceMuted` -> `surface-muted`. */
export function toKebabCase(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
