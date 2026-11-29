'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { renderNote, renderIndex, noteTitle } = require('../scripts/render.js');
const { parseNote, STUB } = require('../scripts/library.js');

const ENTRY = {
  name: 'photo-dedup',
  suffix: 'org-plugin',
  description: 'Use when a photo library has near-duplicate images. Trigger phrases - "find duplicate photos", "dedupe my pictures", "near-duplicate photos".',
  herkunft: 'org-plugin',
  ort: '/Users/x/Developer/projects/neckarshore-skills/photo-autopilot/skills/photo-dedup',
  plugin: 'neckarshore-skills/photo-autopilot',
  status: 'aktiv',
  created: '2026-08-26 17:00',
  lastModified: '2026-08-26 17:00',
};

test('a rendered note round-trips through parseNote', () => {
  const parsed = parseNote(renderNote(ENTRY, ''));
  assert.strictEqual(parsed.frontmatter.title, 'photo-dedup');
  assert.strictEqual(parsed.frontmatter.herkunft, 'org-plugin');
  assert.strictEqual(parsed.frontmatter.description, ENTRY.description);
  assert.strictEqual(parsed.hasNotesHeading, true);
});

test('a title containing a colon round-trips correctly', () => {
  const entry = { ...ENTRY, name: 'skill:colon', suffix: '' };
  const parsed = parseNote(renderNote(entry, ''));
  assert.strictEqual(parsed.frontmatter.title, 'skill:colon');
});

test('the description is carried in full and never cut mid-word', () => {
  const out = renderNote(ENTRY, '');
  assert.ok(out.includes('near-duplicate photos".'), 'description was truncated');
});

test('a long description is cut on a word boundary with an ellipsis', () => {
  const long = { ...ENTRY, description: 'word '.repeat(200).trim() };
  const parsed = parseNote(renderNote(long, ''));
  const value = parsed.frontmatter.description;
  assert.ok(value.length <= 500, 'over the cap');
  assert.ok(value.endsWith('…'), 'no ellipsis');
  assert.doesNotMatch(value, /wor…$/, 'cut mid-word');
});

test('tags come last in the frontmatter', () => {
  const lines = renderNote(ENTRY, '').split('\n');
  const fmEnd = lines.indexOf('---', 1);
  assert.strictEqual(lines[fmEnd - 3], 'tags:');
});

test('a carried notes zone survives verbatim', () => {
  const zone = '\n\nDieser Skill laeuft nur auf dem M2.\n';
  assert.ok(renderNote(ENTRY, zone).endsWith(zone));
});

test('a new note gets the stub', () => {
  assert.ok(renderNote(ENTRY, '').includes(STUB));
});

test('noteTitle appends the origin suffix only when given', () => {
  assert.strictEqual(noteTitle({ name: 'x' }), 'Skill – x');
  assert.strictEqual(noteTitle({ name: 'x', suffix: 'eigen' }), 'Skill – x (eigen)');
});

test('renderIndex numbers rows 1..N with no gaps and sorts A to Z', () => {
  // Same origin/status, so grouping does not reorder these -- this test
  // isolates the numbering + A-Z-sort behaviour; group ordering itself is
  // covered by tests/index.test.js.
  const md = renderIndex([
    { title: 'Skill – b', herkunft: 'eigen', status: 'aktiv', hint: '' },
    { title: 'Skill – a', herkunft: 'eigen', status: 'aktiv', hint: 'p@1' },
  ]);
  const rows = md.split('\n').filter((l) => /^\| \d+ \|/.test(l));
  assert.strictEqual(rows.length, 2);
  assert.match(rows[0], /^\| 1 \| \[\[Skill – a\]\]/);
  assert.match(rows[1], /^\| 2 \| \[\[Skill – b\]\]/);
});

// Issue #122: notes written before render.js existed carry a body line
// `**Plugin/Version:**` under `**Ort:**`. A relocate re-rendered them without
// it, so the visible body lost what the user had read there. The line follows
// the frontmatter field `plugin`: rendered when it is set, absent when empty.
test('a note with a plugin shows it in the body (#122)', () => {
  const entry = { ...ENTRY, plugin: 'claude-plugins-official/sentry@1.0.0' };
  const out = renderNote(entry, '');
  assert.ok(out.includes('**Plugin/Version:** `claude-plugins-official/sentry@1.0.0`'), 'plugin line missing');
  const body = out.slice(out.indexOf('# Skill'));
  assert.ok(body.indexOf('**Ort:**') < body.indexOf('**Plugin/Version:**'), 'plugin line not under Ort');
  assert.ok(body.indexOf('**Plugin/Version:**') < body.indexOf('**Herkunft:**'), 'plugin line not above Herkunft');
});

test('a note without a plugin has no plugin line (#122)', () => {
  const out = renderNote({ ...ENTRY, plugin: '' }, '');
  assert.ok(!out.includes('Plugin/Version'), 'empty plugin rendered a line');
  assert.ok(!/\n\n\n/.test(out.slice(0, out.indexOf('## Notizen'))), 'empty plugin left a gap');
});
