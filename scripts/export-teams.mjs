// Writes the public team list for the website: web/teams.json. Usage: npm run export:teams
//
// The website is public, so only the fields below are ever copied. Students' names (members) and notes stay
// in data/ on the organiser laptop.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(path.join(root, 'data', 'championship.db'), { readOnly: true });
const teams = db.prepare('SELECT number, name, code, color, university FROM teams WHERE withdrawn = 0 ORDER BY number').all();
db.close();

fs.writeFileSync(path.join(root, 'web', 'teams.json'), `[\n${teams.map((t) => `  ${JSON.stringify(t)}`).join(',\n')}\n]\n`);
console.log(`${teams.length} teams written to web/teams.json (no people's names). Now run: npm run build:web`);
