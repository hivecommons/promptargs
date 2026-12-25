/**
 * Pure array-iteration and value-splitting helpers shared by the CLI
 * resolver and the browser builder UI. Dependency-free so this module can be
 * loaded directly in the browser (via ui.html's <script type="module">) as well as bundled/run in
 * Node, keeping both surfaces on the exact same compiled logic.
 */
export function cartesian(arrays) {
    if (arrays.length === 0)
        return [[]];
    const [first, ...rest] = arrays;
    const restCombos = cartesian(rest);
    const result = [];
    for (const val of first) {
        for (const combo of restCombos) {
            result.push([val, ...combo]);
        }
    }
    return result;
}
export function zip(arrays) {
    const maxLen = Math.max(...arrays.map(a => a.length), 1);
    const out = [];
    for (let i = 0; i < maxLen; i++) {
        out.push(arrays.map(a => a[i % a.length]));
    }
    return out;
}
// A run of backslashes right before a comma is read in pairs: each `\\` is a
// literal backslash, and an odd one left over makes the comma literal. So
// `a\,b` is one value `a,b`, while `a\\,b` is `a\` then `b`. Backslashes
// elsewhere are kept as-is.
export const BACKSLASHES_BEFORE_COMMA = /(\\*),/g;
// Split on unescaped commas, then unescape what is left (see above).
// Pieces are trimmed and empty ones dropped.
export function splitUnescaped(raw) {
    const pieces = [];
    let piece = '';
    let last = 0;
    for (const m of raw.matchAll(BACKSLASHES_BEFORE_COMMA)) {
        const bs = m[1].length;
        piece += raw.slice(last, m.index) + '\\'.repeat(bs >> 1);
        last = m.index + m[0].length;
        if (bs % 2 === 1) {
            piece += ',';
        }
        else {
            pieces.push(piece);
            piece = '';
        }
    }
    pieces.push(piece + raw.slice(last));
    return pieces.map(s => s.trim()).filter(Boolean);
}
export function hasGlobChars(piece) {
    return piece.includes('*') || piece.includes('?');
}
// Whether the CLI could expand this flag value into several runs. It decides
// from the text alone, because the browser builder can read neither files nor
// directories: a glob or @file value counts even if it turns out to match one
// thing or nothing. Where the value was typed does not matter — the resolver
// only ever sees the string.
export function mayFanOut(raw) {
    return raw.startsWith('@') || hasGlobChars(raw) || splitUnescaped(raw).length > 1;
}
//# sourceMappingURL=iterate.js.map