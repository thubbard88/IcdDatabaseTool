// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { workbenchPage } from '../src/extension/page';

const page = () => workbenchPage('https://csp.example', (name) => `https://asset.example/${name}`);
const nonces = (html: string) => [/script-src 'nonce-([^']+)'/.exec(html)![1], /<script [^>]*nonce="([^"]+)"/.exec(html)![1]];
afterEach(() => { vi.restoreAllMocks(); });

it('allows its one script by a nonce that is new for every page and does not come from Math.random', () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const seen = Array.from({ length: 20 }, () => {
    const [allowed, carried] = nonces(page());
    expect(carried).toBe(allowed);
    // At least the 128 bits that the CSP specification asks for.
    expect(Buffer.from(allowed, 'base64').length).toBeGreaterThanOrEqual(16);
    return allowed;
  });
  expect(new Set(seen).size).toBe(20);
  expect(random).not.toHaveBeenCalled();
});
it('tells a page which run made it, and lets it read the file of that run', () => {
  const html = workbenchPage('https://csp.example', (name) => `https://asset.example/${name}`, { id: '0badc0de', mark: 'https://host.example/alive', control: 'https://host.example/control' });
  expect(html).toContain('<meta name="icd-run" content="0badc0de" data-mark="https://host.example/alive" data-control="https://host.example/control">');
  expect(html).toContain('connect-src https://csp.example');
  expect(page()).not.toContain('connect-src');
});
it('loads the script and styles, and nothing else from elsewhere', () => {
  expect(page()).toContain('src="https://asset.example/index.js"');
  expect(page()).toContain('href="https://asset.example/index.css"');
  expect(page()).toContain("default-src 'none'");
});
