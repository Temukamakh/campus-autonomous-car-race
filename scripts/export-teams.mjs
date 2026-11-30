// Writes the public team list for the website: web/teams.json. Usage: npm run export:teams
//
// The website is public, so only the fields below are ever copied. Members' names are included because the
// organisers confirmed that the students agreed (30 November 2026). Notes and everything else stay in data/.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(path.join(root, 'data', 'championship.db'), { readOnly: true });
const teams = db.prepare('SELECT number, name, code, color, university, members FROM teams WHERE withdrawn = 0 ORDER BY number').all()
  .map((t) => ({ ...t, members: JSON.parse(t.members) }));
db.close();

fs.writeFileSync(path.join(root, 'web', 'teams.json'), `[\n${teams.map((t) => `  ${JSON.stringify(t)}`).join(',\n')}\n]\n`);
console.log(`${teams.length} teams and ${teams.reduce((n, t) => n + t.members.length, 0)} members' names written to web/teams.json. Now run: npm run build:web`);
