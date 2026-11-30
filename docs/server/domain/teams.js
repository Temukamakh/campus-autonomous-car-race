// Team validation, codes, colours, CSV import and inspection. Pure functions.

export const INSPECTION_ITEMS = ['size', 'battery', 'autonomous', 'start_method'];

export const TEAM_PALETTE = [
  '#3AB8FF', '#FF5D8F', '#FFB020', '#2DD4BF', '#A3E635', '#F97316', '#818CF8', '#F43F5E',
  '#22D3EE', '#FACC15', '#34D399', '#E879F9', '#60A5FA', '#FB923C', '#4ADE80', '#C084FC',
  '#F472B6', '#38BDF8', '#FDE047', '#10B981', '#FCA5A5', '#93C5FD', '#D9F99D', '#FDBA74',
];

// Simple Georgian -> Latin transliteration so codes can be made from Georgian names.
const KA = {
  'ა': 'A', 'ბ': 'B', 'გ': 'G', 'დ': 'D', 'ე': 'E', 'ვ': 'V', 'ზ': 'Z', 'თ': 'T', 'ი': 'I', 'კ': 'K',
  'ლ': 'L', 'მ': 'M', 'ნ': 'N', 'ო': 'O', 'პ': 'P', 'ჟ': 'Z', 'რ': 'R', 'ს': 'S', 'ტ': 'T', 'უ': 'U',
  'ფ': 'P', 'ქ': 'K', 'ღ': 'G', 'ყ': 'Q', 'შ': 'S', 'ჩ': 'C', 'ც': 'C', 'ძ': 'D', 'წ': 'T', 'ჭ': 'C',
  'ხ': 'K', 'ჯ': 'J', 'ჰ': 'H',
};

export function teamStatus(team, inspection) {
  if (team.withdrawn) return 'withdrawn';
  const results = INSPECTION_ITEMS.map((i) => inspection?.[i]?.result);
  if (results.every((r) => r === 'pass')) return 'passed';
  if (results.some((r) => r === 'fail')) return 'failed';
  if (team.checked_in || team.checkedIn) return 'checked_in';
  return 'registered';
}

/** Suggest a unique 3-letter code from a team name. */
export function suggestCode(name, taken) {
  const latin = [...String(name || '')].map((c) => KA[c] ?? c).join('').toUpperCase().replace(/[^A-Z]/g, '');
  const consonants = latin.replace(/[AEIOU]/g, '');
  const candidates = [];
  if (latin.length >= 3) candidates.push(latin.slice(0, 3));
  if (latin.length >= 1 && consonants.length >= 2) candidates.push(latin[0] + consonants.replace(latin[0], '').slice(0, 2));
  for (let i = 1; i < latin.length; i++) for (let j = i + 1; j < latin.length; j++) candidates.push(latin[0] + latin[i] + latin[j]);
  for (const c of candidates) if (c.length === 3 && !taken.has(c)) return c;
  const base = (latin + 'XXX').slice(0, 2);
  for (let k = 0; k < 26; k++) {
    const c = base + String.fromCharCode(65 + k);
    if (!taken.has(c)) return c;
  }
  for (let k = 0; k < 26 * 26 * 26; k++) {
    const c = String.fromCharCode(65 + Math.floor(k / 676), 65 + (Math.floor(k / 26) % 26), 65 + (k % 26));
    if (!taken.has(c)) return c;
  }
  throw new Error('No free team code');
}

export function nextColor(usedColors) {
  // The palette colour used least so far (palette order breaks ties): more teams than colours cycle evenly.
  const count = new Map(TEAM_PALETTE.map((c) => [c, 0]));
  for (const c of usedColors) { const k = c.toUpperCase(); if (count.has(k)) count.set(k, count.get(k) + 1); }
  return TEAM_PALETTE.reduce((best, c) => (count.get(c) < count.get(best) ? c : best), TEAM_PALETTE[0]);
}

/**
 * Validate a team form. existing: other teams [{id, number, code}]. Returns cleaned fields or throws Error.
 */
export function validateTeam(input, existing, selfId = null) {
  const others = existing.filter((t) => t.id !== selfId);
  const name = String(input.name ?? '').trim();
  if (!name) throw new Error('Team name is required');
  if (name.length > 60) throw new Error('Team name is too long (max 60)');

  let number = input.number === '' || input.number == null ? null : Number(input.number);
  if (number == null) number = Math.max(0, ...others.map((t) => t.number)) + 1;
  if (!Number.isInteger(number) || number < 1 || number > 999) throw new Error('Race number must be a whole number from 1 to 999');
  if (others.some((t) => t.number === number)) throw new Error(`Race number ${number} is already used`);

  let code = String(input.code ?? '').trim().toUpperCase();
  const taken = new Set(others.map((t) => t.code));
  if (!code) code = suggestCode(name, taken);
  if (!/^[A-Z]{3}$/.test(code)) throw new Error('Code must be exactly three letters A–Z');
  if (taken.has(code)) throw new Error(`Code ${code} is already used`);

  let color = String(input.color ?? '').trim();
  if (!color) color = nextColor(others.map((t) => t.color).filter(Boolean));
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('Colour must look like #3AB8FF');

  const members = (Array.isArray(input.members) ? input.members : String(input.members ?? '').split(/[|;\n]/))
    .map((m) => String(m).trim())
    .filter(Boolean)
    .slice(0, 10);

  return {
    number,
    name,
    code,
    color: color.toUpperCase(),
    members,
    robot: String(input.robot ?? '').trim().slice(0, 60),
    university: String(input.university ?? '').trim().slice(0, 100),
    notes: String(input.notes ?? '').slice(0, 2000),
  };
}

// ---------------------------------------------------------------- CSV

/** Minimal RFC-4180 parser. Detects ',' or ';' (Excel in many locales uses ';'). */
export function parseCsv(text) {
  const src = String(text).replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

const HEADER_ALIASES = {
  number: ['number', 'no', 'nr', 'race number', '#'],
  name: ['name', 'team', 'team name'],
  code: ['code', 'tla'],
  color: ['color', 'colour', 'team colour', 'team color'],
  robot: ['robot', 'robot name', 'car'],
  university: ['university', 'faculty', 'university/faculty'],
  members: ['members', 'member names'],
  notes: ['notes', 'note'],
};

/** Convert CSV text to team inputs. Members can be one "members" column (separated by | or ;) or member1..member5. */
export function csvToTeams(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('The CSV needs a header row and at least one team');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = header.findIndex((h) => aliases.includes(h));
    if (idx >= 0) col[key] = idx;
  }
  const memberCols = header.map((h, i) => (/^member\s*\d+$/.test(h) ? i : -1)).filter((i) => i >= 0);
  if (col.name == null) throw new Error('The CSV needs a "name" column');
  return rows.slice(1).map((r, i) => {
    const get = (k) => (col[k] == null ? '' : (r[col[k]] ?? '').trim());
    const members = col.members != null ? get('members') : memberCols.map((c) => (r[c] ?? '').trim()).filter(Boolean);
    return { line: i + 2, number: get('number'), name: get('name'), code: get('code'), color: get('color'), robot: get('robot'), university: get('university'), members, notes: get('notes') };
  });
}

export const CSV_TEMPLATE = 'number,name,code,color,robot,university,member1,member2,member3,notes\n1,Volta Racing,VLT,#3AB8FF,Sparky,Faculty of Engineering,Nino,Giorgi,Ana,\n';
