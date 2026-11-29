'use strict';
// inventory.js — read the real skill inventory from NAMED sources only.
//
// This is the first OVA skill that reads outside the vault, so the fence is
// explicit: every path here comes from the caller's config or from
// installed_plugins.json. There is no search, no glob over a projects folder,
// no auto-detection. readdir reaches exactly one level into a skills/ directory
// and stops. The one other read is `<source root>/.claude-plugin/plugin.json`,
// a fixed path inside a root the user named (issue #123). Outside the vault
// this module is read-only, always.

const fs = require('node:fs');
const path = require('node:path');

function readSkillDescription(skillDir) {
  try {
    const text = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
    const fm = text.match(/^---\n([\s\S]*?)\n---/);
    if (!fm) return '';
    const m = fm[1].match(/^description: *(.*)$/m);
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

// One level of readdir, never a recursive walk.
function skillsIn(skillsDir) {
  let entries = [];
  try {
    entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') {
      return [];
    }
    throw new Error(`skills directory is not readable at ${skillsDir}: ${err.message}`);
  }
  // A SYMLINK is accepted alongside a real directory: readdirSync reports
  // isDirectory() === false for one, and dropping it made the repo's own
  // documented direct-symlink install mode invisible to the inventory -- which
  // is not a cosmetic gap, because a skill missing from the inventory is a
  // skill the apply path retires. The SKILL.md test below follows the link and
  // is what actually decides: a dangling link, or one pointing at a file or at
  // a directory without a SKILL.md, still yields nothing.
  return entries
    .filter((e) => e.isDirectory() || e.isSymbolicLink())
    .map((e) => path.join(skillsDir, e.name))
    .filter((d) => fs.existsSync(path.join(d, 'SKILL.md')));
}

// The plugin name a source root declares in .claude-plugin/plugin.json, or
// null. A missing manifest is a normal repo (not every source root is a
// plugin); an unreadable or malformed one is reported, because it silently
// switches the fold below off for that root.
function readManifestName(root, warnings) {
  const file = path.join(root, '.claude-plugin', 'plugin.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return { name: null, missing: true };
    warnings.push(`${file} is not readable (${err.message}); skills of ${root} are not folded with an installed plugin`);
    return { name: null, missing: false };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    warnings.push(`${file} is not valid JSON (${err.message}); skills of ${root} are not folded with an installed plugin`);
    return { name: null, missing: false };
  }
  if (!parsed || typeof parsed.name !== 'string' || parsed.name === '') {
    warnings.push(`${file} has no string "name"; skills of ${root} are not folded with an installed plugin`);
    return { name: null, missing: false };
  }
  return { name: parsed.name, missing: false };
}

// Issue #123. An installed plugin and a source root that declare the same
// plugin name are one plugin: a skill present in both is ONE skill, and the
// source root's entry wins, unchanged. Its path carries no version and exists
// on a Mac without the install, so a note's `ort` stays the same across
// upgrades and across Macs sharing one synced config. The installed copy is
// dropped from the inventory and reported as a fold, never silently.
// Not folded: a skill only one side has (each is kept as it is), and a source
// root without a usable manifest (it still raises the conflict it raised
// before, and that root is named in a warning, so the user knows why the fold
// did not apply).
function foldInstalled(installedRows, sourceRows, warnings) {
  const sourceByPluginSkill = new Map();
  for (const r of sourceRows) {
    if (r.pluginName) sourceByPluginSkill.set(`${r.pluginName}\u0000${r.entry.name}`, r.entry);
  }
  const folded = [];
  const kept = [];
  for (const r of installedRows) {
    const source = sourceByPluginSkill.get(`${r.pluginName}\u0000${r.entry.name}`);
    if (source) {
      folded.push({ name: r.entry.name, plugin: r.pluginName, installed: r.entry.ort, source: source.ort });
    } else {
      kept.push(r.entry);
    }
  }
  // Same name AND same herkunft is what raises duplicate-inventory-entry; a
  // name shared with an external plugin never did and is not worth a word.
  const installedKeys = new Set(installedRows.map((r) => `${r.entry.name}\u0000${r.entry.herkunft}`));
  for (const root of new Set(sourceRows.filter((r) => r.manifestMissing).map((r) => r.root))) {
    const clash = sourceRows
      .filter((r) => r.root === root && installedKeys.has(`${r.entry.name}\u0000${r.entry.herkunft}`))
      .map((r) => r.entry.name);
    if (clash.length > 0) {
      warnings.push(`${path.join(root, '.claude-plugin', 'plugin.json')} does not exist; ${clash.length} skill(s) of ${root} share a name with an installed plugin and are not folded (${clash.join(', ')})`);
    }
  }
  return { kept, folded };
}

function buildInventory(options) {
  return buildInventoryWithFolds(options).inventory;
}

function buildInventoryWithFolds({ ownSkillsDir, installedPluginsPath, sourceRoots }) {
  const out = [];
  const warnings = [];
  const installedRows = [];
  const sourceRows = [];

  for (const dir of skillsIn(ownSkillsDir)) {
    out.push({
      name: path.basename(dir), herkunft: 'eigen', ort: dir,
      plugin: '', description: readSkillDescription(dir),
    });
  }

  let installed = { plugins: {} };
  try {
    installed = JSON.parse(fs.readFileSync(installedPluginsPath, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') {
      /* no plugins installed is a valid state */
    } else {
      throw new Error(`installed plugins manifest is unreadable at ${installedPluginsPath}: ${err.message}`);
    }
  }
  // JSON.parse('null') returns null, and JSON.parse('[]') returns an array:
  // both reach `.plugins` and either throw or read as empty. An empty
  // inventory is not a harmless outcome here -- the apply path retires every
  // skill it cannot see -- so a manifest whose root is not a plain object is
  // refused with the same message an unreadable file gets, rather than
  // quietly becoming "no plugins installed".
  if (installed === null || typeof installed !== 'object' || Array.isArray(installed)) {
    throw new Error(`installed plugins manifest is unreadable at ${installedPluginsPath}: root is not an object`);
  }
  for (const [key, value] of Object.entries(installed.plugins || {})) {
    const [pluginName, marketplace = ''] = key.split('@');
    const herkunft = /neckarshore/i.test(key) ? 'org-plugin' : 'extern';
    for (const entry of Array.isArray(value) ? value : [value]) {
      // Nothing guards the shape of ~/.claude/plugins/installed_plugins.json --
      // it is a file the user (or another tool) can hand-edit. An entry that
      // is a bare string, null, or an object without installPath reached
      // path.join() unchecked and ended the whole run with a TypeError. An
      // unusable entry is one entry's problem, not the inventory's: skip it
      // and read the rest.
      if (!entry || typeof entry.installPath !== 'string' || entry.installPath === '') {
        // Reported, never swallowed: a skipped entry takes its skills out of
        // the inventory, and a skill missing from the inventory is what the
        // apply path retires. The run continues -- one unusable entry is not
        // the whole manifest's problem -- but it does not continue quietly.
        console.error(`warnung: eintrag "${key}" im plugin-manifest hat keinen brauchbaren installPath und wird uebersprungen`);
        continue;
      }
      const hint = `${marketplace}/${pluginName}@${entry.version || 'unbekannt'}`;
      for (const dir of skillsIn(path.join(entry.installPath, 'skills'))) {
        installedRows.push({
          pluginName,
          entry: {
            name: path.basename(dir), herkunft, ort: dir,
            plugin: hint, description: readSkillDescription(dir),
          },
        });
      }
    }
  }

  for (const root of sourceRoots || []) {
    const label = path.basename(path.dirname(root)) + '/' + path.basename(root);
    const dirs = skillsIn(path.join(root, 'skills'));
    // Read only for a root that has skills: an empty or missing root has
    // nothing to fold, and a warning about its manifest would be noise.
    const manifest = dirs.length > 0 ? readManifestName(root, warnings) : { name: null, missing: true };
    for (const dir of dirs) {
      sourceRows.push({
        root, pluginName: manifest.name, manifestMissing: manifest.missing,
        entry: {
          name: path.basename(dir), herkunft: 'org-plugin', ort: dir,
          plugin: label, description: readSkillDescription(dir),
        },
      });
    }
  }

  const { kept, folded } = foldInstalled(installedRows, sourceRows, warnings);
  out.push(...kept, ...sourceRows.map((r) => r.entry));

  const inventory = out.sort((a, b) =>
    a.name.localeCompare(b.name) || a.herkunft.localeCompare(b.herkunft));
  folded.sort((a, b) => a.name.localeCompare(b.name) || a.plugin.localeCompare(b.plugin));
  return { inventory, folded, warnings };
}

module.exports = { buildInventory, buildInventoryWithFolds, readSkillDescription, skillsIn };
