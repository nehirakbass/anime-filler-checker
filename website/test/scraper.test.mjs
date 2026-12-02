/**
 * Weekly scraper (scripts/scrape-all-shows.js) — parsing and the guard that
 * keeps one show's data from being stored under another show's slug.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { extractShowLinks, parseEpisodes, extractTitle, pageMatchesIndex } =
  require('../scripts/scrape-all-shows.js');

test('pageMatchesIndex rejects a page that belongs to another show', () => {
  assert.equal(pageMatchesIndex('Blue Lock', 'Black Clover Film Filler List'), false);
  assert.equal(pageMatchesIndex("Cells at Work!", 'Code Geass: Lelouch of the Rebellion Special Edition Filler List'), false);
});

test('pageMatchesIndex accepts the same show despite suffixes/punctuation', () => {
  assert.equal(pageMatchesIndex('Naruto Shippuden', 'Naruto Shippuden Filler List'), true);
  assert.equal(pageMatchesIndex('Hunter x Hunter (2011)', 'Hunter x Hunter Filler List'), true);
  assert.equal(pageMatchesIndex('Dr. Stone', 'Dr. Stone Filler List'), true);
});

test('extractShowLinks reads slugs/titles and skips non-show links', () => {
  const html = `
    <a href="/shows/naruto">Naruto</a>
    <a href="/shows/naruto">Naruto (dup)</a>
    <a href="/shows/latest-updates">Latest</a>
    <a href="/shows/bleach/extra">nested</a>
    <a href="/shows/pok%C3%A9mon">Pokémon</a>`;
  assert.deepEqual(extractShowLinks(html), [
    { slug: 'naruto', title: 'Naruto' },
    { slug: 'pokémon', title: 'Pokémon' },
  ]);
});

test('parseEpisodes maps AFL row classes to episode types', () => {
  const html = `<table>
    <tr class="manga_canon even"><td>1</td><td>A</td></tr>
    <tr class="filler odd"><td>2</td><td>B</td></tr>
    <tr class="mixed_canon/filler"><td>3</td><td>C</td></tr>
    <tr class="anime_canon"><td>4</td><td>D</td></tr>
    <tr class="header"><td>#</td><td>Title</td></tr>
  </table>`;
  const eps = parseEpisodes(html);
  assert.deepEqual(eps.map((e) => [e.number, e.type]), [[1, 'canon'], [2, 'filler'], [3, 'mixed'], [4, 'anime_canon']]);
});

test('extractTitle reads the page <h1>', () => {
  assert.equal(extractTitle('<h1 class="x"> <span>Bleach</span> Filler List </h1>'), 'Bleach Filler List');
  assert.equal(extractTitle('<p>no heading</p>'), null);
});
