/** A name that people type, as the name of a variable: "has key" is has_key. */
export const variableName = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^(?=\d)/, '_')
    .replace(/_+$/, '')
    .slice(0, 32);
