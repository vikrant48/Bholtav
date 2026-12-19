import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HomePage from './page';

describe('HomePage', () => {
  it('renders the Bholtav heading', () => {
    const html = renderToStaticMarkup(<HomePage />);
    expect(html).toContain('<h1');
    expect(html).toContain('Bholtav');
  });
});
