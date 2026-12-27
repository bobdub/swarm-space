import { expect, it } from 'vitest';
import { typedWebAddress, webSearchLink } from '../webAddress';

it.each([
  ['duckduckgo.com', 'https://duckduckgo.com/'],
  [' Example.org/a?b=1#c ', 'https://example.org/a?b=1#c'],
  ['example.org:8080/x', 'https://example.org:8080/x'],
  ['http://example.org', 'http://example.org/'],
])('reads %s as a web address', (typed, link) => {
  expect(typedWebAddress(typed)?.href).toBe(link);
});

it.each(['', 'roses', 'red roses', 'what is duckduckgo.com', 'me@example.com', 'v1.5', 'javascript:alert(1)', 'file:///etc/x.com', 'https://', 'swarm://garden'])(
  'leaves %j to the search', (typed) => { expect(typedWebAddress(typed)).toBeNull(); },
);

it('searches DuckDuckGo for the words, whatever is in them', () => {
  expect(webSearchLink('')).toBe('https://duckduckgo.com/');
  expect(webSearchLink(' cats & dogs#1 ')).toBe('https://duckduckgo.com/?q=cats%20%26%20dogs%231');
});
