import { newSavedSearchesIndexName } from '@bholtav/search';
import { savedSearchesIndexIsCurrent } from './saved-search-indexing.processor.js';

describe('savedSearchesIndexIsCurrent', () => {
  it('accepts an index built for the current index versions', () => {
    expect(savedSearchesIndexIsCurrent('bholtav', [newSavedSearchesIndexName('bholtav')])).toBe(
      true,
    );
  });

  it('asks for a rebuild when the index is older or missing', () => {
    expect(
      savedSearchesIndexIsCurrent('bholtav', ['bholtav-saved-searches-v0-l1-20260101000000']),
    ).toBe(false);
    expect(savedSearchesIndexIsCurrent('bholtav', [])).toBe(false);
  });
});
