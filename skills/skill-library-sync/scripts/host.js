'use strict';
// host.js — the name of the machine this run is on (issue #126).
//
// On macOS `scutil --get LocalHostName` is the name the user gave the Mac
// (System Settings > Sharing) and it is stable. os.hostname() is not: measured
// 2026-11-29 it returned "germanmacminim2lan" on a Mac whose LocalHostName is
// "M2mini", a name derived from the network it was on. Elsewhere, or if scutil
// fails, os.hostname() is the fallback.

const os = require('node:os');
const { execFileSync } = require('node:child_process');

function currentHost() {
  if (process.platform === 'darwin') {
    try {
      const name = execFileSync('scutil', ['--get', 'LocalHostName'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000,
      }).trim();
      if (name) return name;
    } catch { /* fall back below */ }
  }
  return os.hostname();
}

// Host names are case-insensitive (DNS, Bonjour); "M2mini" and "m2mini" are one machine.
function sameHost(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

module.exports = { currentHost, sameHost };
