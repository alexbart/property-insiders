import { expect, it } from 'vitest';
import { previewListingFee } from '../src/modules/finance/listing-fee';

const charged = new Set(['contract-1']);

it.each([
  ['contract-1', true, false],
  ['contract-2', false, false],
  ['contract-2', true, true],
] as const)('checks contract %s with approval %s', (id, approved, eligible) => {
  expect(previewListingFee({ id, approved }, charged)).toEqual({
    contractId: id,
    eligible,
    postingEnabled: false,
  });
});

it('rejects a missing contract identity', () => {
  expect(() => previewListingFee({ id: ' ', approved: true }, charged)).toThrow();
});
