import { describe, it } from 'node:test';
import assert from 'node:assert';
import { cartesian, mayFanOut, splitUnescaped, zip } from './iterate.js';
describe('cartesian', () => {
    it('returns a single empty combo for no arrays', () => {
        assert.deepStrictEqual(cartesian([]), [[]]);
    });
    it('builds every combination across arrays', () => {
        assert.deepStrictEqual(cartesian([['a', 'b'], ['1', '2']]), [['a', '1'], ['a', '2'], ['b', '1'], ['b', '2']]);
    });
});
describe('zip', () => {
    it('pairs equal-length arrays 1:1', () => {
        assert.deepStrictEqual(zip([['a', 'b', 'c'], ['1', '2', '3']]), [['a', '1'], ['b', '2'], ['c', '3']]);
    });
    it('wraps shorter arrays around to match the longest one', () => {
        assert.deepStrictEqual(zip([['a', 'b', 'c'], ['1', '2']]), [['a', '1'], ['b', '2'], ['c', '1']]);
    });
});
describe('splitUnescaped', () => {
    it('splits on unescaped commas, trims, and drops empty pieces', () => {
        assert.deepEqual(splitUnescaped('a.go, b.go ,c.go'), ['a.go', 'b.go', 'c.go']);
        assert.deepEqual(splitUnescaped('a,,b,'), ['a', 'b']);
    });
    it('reads backslashes before a comma in pairs', () => {
        assert.deepEqual(splitUnescaped('a\\,b,c'), ['a,b', 'c']);
        assert.deepEqual(splitUnescaped('C:\\dir\\\\,D:\\x'), ['C:\\dir\\', 'D:\\x']);
    });
});
describe('mayFanOut', () => {
    it('is true for values the CLI can expand into several runs', () => {
        for (const raw of ['a,b', 'src/*.go', 'src/?.go', '@list.txt', 'a.go,src/*.go']) {
            assert.equal(mayFanOut(raw), true, raw);
        }
    });
    it('is false for values that always stay a single run', () => {
        for (const raw of ['', '-', 'a.go', 'a\\,b', 'a,', 'me@example.com']) {
            assert.equal(mayFanOut(raw), false, raw);
        }
    });
});
//# sourceMappingURL=iterate.test.js.map