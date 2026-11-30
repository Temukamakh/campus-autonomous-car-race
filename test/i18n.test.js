// Every t('key') used in the browser code must exist in the English translation file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dict = JSON.parse(fs.readFileSync(path.join(root, 'public/i18n/en.json'), 'utf8'));
const has = (k) => typeof k.split('.').reduce((o, x) => o?.[x], dict) === 'string';

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(js|html)$/.test(e.name) ? [p] : [];
  });
}

test('all translation keys exist in en.json', () => {
  const missing = [];
  for (const file of sourceFiles(path.join(root, 'public'))) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bt\(\s*(['"])([^'"]+)\1/g)) if (!has(m[2])) missing.push(`${m[2]} (${path.basename(file)})`);
    for (const m of src.matchAll(/data-t="([^"]+)"/g)) if (!has(m[1])) missing.push(`${m[1]} (${path.basename(file)})`);
  }
  assert.deepEqual(missing, []);
});

test('dynamic keys used in the code exist for every value', () => {
  const groups = {
    'run.status': ['finished', 'dnf', 'crossed', 'dns'],
    'race.statusShort': ['finished', 'dnf', 'crossed', 'dns'],
    'status': ['registered', 'checked_in', 'failed', 'passed', 'withdrawn'],
    'quali.roundName': ['A', 'B', 'C', 'LC'],
    'quali.help': ['A', 'B', 'C', 'LC'],
    'quali.group': ['1', '2', '3'],
    'quali.heatStatus': ['pending', 'done', 'cancelled'],
    'inspection.item': ['size', 'battery', 'autonomous', 'start_method'],
    'inspection.help': ['size', 'battery', 'autonomous', 'start_method'],
    'nav': ['race', 'teams', 'inspection', 'qualifying', 'swiss', 'knockout', 'screen', 'timetable', 'data', 'settings', 'audit'],
    'timetable.block': ['inspection', 'practice', 'lunch', 'awards'],
    'timetable': ['day1', 'day2'],
    'screen.reached': ['final', 'third', 'sf', 'qf'],
    'screen.mode': ['now', 'result', 'last'],
    'screen.banner': ['fastest', 'penalty', 'crossed'],
    'screenTab.view': ['auto', 'tower', 'ontrack', 'quali', 'standings', 'knockout', 'results', 'upcoming', 'classification', 'welcome'],
    'screenTab.viewHelp': ['auto', 'tower', 'ontrack', 'quali', 'standings', 'knockout', 'results', 'upcoming', 'classification', 'welcome'],
    'screenTab.phase': ['setup', 'qualifying', 'swiss', 'knockout', 'finished'],
    'ko.roundName': ['QF', 'SF', '3P', 'F'],
    'ko.reason': ['both', 'time', 'progress', 'seed', 'walkover'],
    'ko.howName': ['champion', 'final', 'third', 'sf', 'qf', 'swiss'],
    'swiss.result': ['win', 'loss', 'draw', 'progress'],
    'lane': ['white', 'black', 'whiteShort', 'blackShort'],
    'timing': ['purple', 'green', 'yellow'],
    'stage': ['quali', 'swiss', 'ko'],
  };
  const missing = [];
  for (const [prefix, values] of Object.entries(groups)) for (const v of values) if (!has(`${prefix}.${v}`)) missing.push(`${prefix}.${v}`);
  assert.deepEqual(missing, []);
});

test('every setting has a label and help text', async () => {
  const { SETTINGS_SCHEMA, SETTINGS_GROUPS } = await import('../public/js/shared/settings.js');
  const missing = [];
  for (const d of SETTINGS_SCHEMA) {
    if (!has(`settings.${d.key}`)) missing.push(`settings.${d.key}`);
    if (typeof dict.settings.help[d.key] !== 'string') missing.push(`settings.help.${d.key}`);
    for (const o of d.options ?? []) if (!has(`settings.opt.${o}`)) missing.push(`settings.opt.${o}`);
  }
  for (const g of SETTINGS_GROUPS) if (!has(`settings.group.${g}`)) missing.push(`settings.group.${g}`);
  assert.deepEqual(missing, []);
});
