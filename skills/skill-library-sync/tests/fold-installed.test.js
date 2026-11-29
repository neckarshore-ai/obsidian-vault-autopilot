'use strict';
// Issue #123: on a Mac where a plugin is installed AND its repo is a source
// root, every skill of that plugin appeared twice in the inventory (cache path
// and repo path, both org-plugin) and the run declined on a
// duplicate-inventory-entry conflict. On a Mac without the install, the repo
// had to be a source root or the notes looked gone. One synced config could not
// fit both. The fold: when a source root's .claude-plugin/plugin.json names the
// same plugin as an installed entry, a skill present in both is ONE skill, and
// the source root's entry wins -- its path does not carry a version and exists
// on a Mac without the install, so `ort` stays the same across Macs and
// upgrades.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildInventory, buildInventoryWithFolds } = require('../scripts/inventory.js');
const { diffLibrary } = require('../scripts/diff.js');

function skill(dir, name) {
  const d = path.join(dir, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} does it\n---\n`);
  return d;
}

function manifest(root, content) {
  fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), content);
}

// A repo `ova` (source root) and the same plugin installed from a marketplace.
// Repo skills: shared, repo-only. Installed skills: shared, cache-only.
function fixture({ manifestContent = JSON.stringify({ name: 'ova' }), pluginKey = 'ova@neckarshore-ai' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-fold-'));
  const own = path.join(root, 'own-skills');
  fs.mkdirSync(own);
  const repo = path.join(root, 'projects', 'ova');
  skill(path.join(repo, 'skills'), 'shared');
  skill(path.join(repo, 'skills'), 'repo-only');
  if (manifestContent !== null) manifest(repo, manifestContent);
  const cache = path.join(root, 'cache', 'neckarshore-ai', 'ova', '0.3.0');
  skill(path.join(cache, 'skills'), 'shared');
  skill(path.join(cache, 'skills'), 'cache-only');
  const installed = path.join(root, 'installed_plugins.json');
  fs.writeFileSync(installed, JSON.stringify({
    plugins: { [pluginKey]: [{ installPath: cache, version: '0.3.0' }] },
  }));
  return { own, repo, cache, installed, opts: { ownSkillsDir: own, installedPluginsPath: installed, sourceRoots: [repo] } };
}

const named = (inv, name) => inv.filter((e) => e.name === name);

test('a skill in both the repo and the installed plugin is one entry with the repo ort', () => {
  const f = fixture();
  const inv = buildInventory(f.opts);
  const shared = named(inv, 'shared');
  assert.strictEqual(shared.length, 1);
  assert.strictEqual(shared[0].ort, path.join(f.repo, 'skills', 'shared'));
  assert.strictEqual(shared[0].plugin, 'projects/ova', 'the source root entry is kept as it is');
});

test('a skill only in the repo is kept', () => {
  const f = fixture();
  assert.strictEqual(named(buildInventory(f.opts), 'repo-only').length, 1);
});

test('a skill only in the installed plugin is kept with its cache ort', () => {
  const f = fixture();
  const only = named(buildInventory(f.opts), 'cache-only');
  assert.strictEqual(only.length, 1);
  assert.strictEqual(only[0].ort, path.join(f.cache, 'skills', 'cache-only'));
});

test('the fold is reported, never silent', () => {
  const f = fixture();
  const { folded } = buildInventoryWithFolds(f.opts);
  assert.deepStrictEqual(folded, [{
    name: 'shared', plugin: 'ova',
    installed: path.join(f.cache, 'skills', 'shared'),
    source: path.join(f.repo, 'skills', 'shared'),
  }]);
});

test('a source root without plugin.json does not fold and still yields the conflict', () => {
  const f = fixture({ manifestContent: null });
  const inv = buildInventory(f.opts);
  assert.strictEqual(named(inv, 'shared').length, 2);
  const d = diffLibrary(inv, []);
  assert.ok(d.conflicts.some((c) => c.kind === 'duplicate-inventory-entry' && c.detail.name === 'shared'));
});

test('a malformed plugin.json is warned about and does not fold', () => {
  const f = fixture({ manifestContent: '{ not json' });
  const { inventory, warnings } = buildInventoryWithFolds(f.opts);
  assert.strictEqual(named(inventory, 'shared').length, 2);
  assert.ok(warnings.some((w) => w.includes('plugin.json') && w.includes(f.repo)), `warnings: ${JSON.stringify(warnings)}`);
});

test('a plugin.json whose name is not a string does not fold', () => {
  const f = fixture({ manifestContent: JSON.stringify({ name: 42 }) });
  const { inventory, warnings } = buildInventoryWithFolds(f.opts);
  assert.strictEqual(named(inventory, 'shared').length, 2);
  assert.ok(warnings.length >= 1);
});

test('a source root without plugin.json warns only when a fold could have applied', () => {
  const f = fixture({ manifestContent: null });
  assert.strictEqual(buildInventoryWithFolds(f.opts).warnings.length, 1, 'name collision -> one warning');
  const g = fixture({ manifestContent: null, pluginKey: 'other@vendor' });
  assert.strictEqual(buildInventoryWithFolds(g.opts).warnings.length, 0, 'no collision -> nothing to say');
});

test('an installed plugin with another name is left alone even when a skill name matches', () => {
  const f = fixture({ pluginKey: 'other@vendor' });
  const inv = buildInventory(f.opts);
  const shared = named(inv, 'shared');
  assert.strictEqual(shared.length, 2);
  assert.deepStrictEqual(shared.map((e) => e.herkunft).sort(), ['extern', 'org-plugin']);
});

test('an existing note at the cache ort is relocated to the repo ort, not retired or created', () => {
  const f = fixture();
  const cacheOrt = path.join(f.cache, 'skills', 'shared');
  const noteAtCache = {
    title: 'Skill – shared (org-plugin)', name: 'shared', suffix: 'org-plugin',
    frontmatter: { ort: cacheOrt, status: 'aktiv' },
  };
  const d = diffLibrary(buildInventory(f.opts), [noteAtCache]);
  assert.strictEqual(d.relocated.length, 1);
  assert.strictEqual(d.relocated[0].ort, path.join(f.repo, 'skills', 'shared'));
  assert.strictEqual(d.retired.length, 0);
  assert.strictEqual(d.created.filter((c) => c.name === 'shared').length, 0);
  assert.strictEqual(d.conflicts.length, 0);
});

test('without the install the same config gives the same ort (one config fits both Macs)', () => {
  const f = fixture();
  const withInstall = named(buildInventory(f.opts), 'shared')[0].ort;
  fs.writeFileSync(f.installed, JSON.stringify({ plugins: {} }));
  const withoutInstall = named(buildInventory(f.opts), 'shared')[0].ort;
  assert.strictEqual(withInstall, withoutInstall);
});
