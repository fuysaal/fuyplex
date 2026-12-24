/**
 * A PowerShell single-quoted string. PowerShell also ends such a string at the curly
 * quotes U+2018, U+2019, U+201A and U+201B, so every one of them is doubled.
 */
export const psQuote = (s: string): string => `'${s.replace(/['\u2018-\u201b]/g, '$&$&')}'`
