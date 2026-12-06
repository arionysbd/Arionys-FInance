// Subsidiary code rules, shared by the API and the create form (no server-only imports here).

export const ENTITY_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,11}$/;

/** Suggests a short code from a name, e.g. "Arionys Tech Ltd" -> "AT". */
export function suggestEntityCode(name = '') {
  const SUFFIXES = new Set(['ltd', 'limited', 'inc', 'plc', 'llc', 'pvt', 'private', 'co', 'company', 'corp', 'the', 'and', '&', 'of']);
  const words = name.replace(/[^a-z0-9& ]/gi, ' ').split(/\s+/).filter(w => w && !SUFFIXES.has(w.toLowerCase()));
  let code = words.length > 1 ? words.map(w => w[0]).join('') : (words[0] || '').slice(0, 3);
  code = code.toUpperCase().slice(0, 6);
  return code.length >= 2 ? code : 'SUB';
}
