import { describe, expect, it } from 'vitest';
import { newIds } from '../src/notify';

describe('newIds', () => {
  it('finds only what appeared', () => {
    expect(newIds(['a', 'b'], ['b', 'c', 'd'])).toEqual(['c', 'd']);
    expect(newIds(['a'], ['a'])).toEqual([]);
    expect(newIds([], ['x'])).toEqual(['x']);
    expect(newIds(['a', 'b'], [])).toEqual([]);
  });
});
