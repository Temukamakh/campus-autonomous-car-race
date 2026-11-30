// Browser stand-in for node:crypto. The server code needs these synchronously, which the browser's own
// crypto.subtle cannot do, so scrypt (RFC 7914) is written out here. It gives exactly the same result as Node
// (see test/web.test.js), so a backup's PIN works in both the laptop version and the browser version.
import { Buffer } from './buffer.js';

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Buffer(n));
}

/** Unbiased random integer in [min, max). */
export function randomInt(min, max) {
  const range = max - min;
  const limit = Math.floor(2 ** 32 / range) * range;
  const a = new Uint32Array(1);
  do globalThis.crypto.getRandomValues(a); while (a[0] >= limit);
  return min + (a[0] % range);
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ---------------------------------------------------------------- SHA-256, HMAC, PBKDF2
const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  // The constants are the fractional parts of the cube/square roots of the first primes.
  const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) H0[n] = frac(Math.sqrt(p));
    K[n++] = frac(Math.cbrt(p));
  }
}
const rotr = (x, n) => (x >>> n) | (x << (32 - n));

function sha256(data) {
  const padded = new Uint8Array((((data.length + 8) >> 6) + 1) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(data.length / 2 ** 29));
  view.setUint32(padded.length - 4, (data.length << 3) >>> 0);
  const s = H0.slice();
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const b = w[i - 2];
      w[i] = w[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, h] = s;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    s[0] += a; s[1] += b; s[2] += c; s[3] += d; s[4] += e; s[5] += f; s[6] += g; s[7] += h;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  s.forEach((x, i) => ov.setUint32(i * 4, x));
  return out;
}

function hmac(key, data) {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  const inner = new Uint8Array(64 + data.length);
  inner.set(k.map((b) => b ^ 0x36));
  inner.set(data, 64);
  const outer = new Uint8Array(96);
  outer.set(k.map((b) => b ^ 0x5c));
  outer.set(sha256(inner), 64);
  return sha256(outer);
}

/** PBKDF2-HMAC-SHA256 with one iteration, which is all scrypt uses. */
function pbkdf2(password, salt, length) {
  const out = new Uint8Array(length);
  const block = new Uint8Array(salt.length + 4);
  block.set(salt);
  for (let i = 1, at = 0; at < length; i++, at += 32) {
    new DataView(block.buffer).setUint32(salt.length, i);
    out.set(hmac(password, block).subarray(0, Math.min(32, length - at)), at);
  }
  return out;
}

// ---------------------------------------------------------------- scrypt
const rotl = (x, n) => (x << n) | (x >>> (32 - n));

function salsa8(B, x) {
  x.set(B);
  for (let i = 0; i < 4; i++) {
    x[4] ^= rotl(x[0] + x[12], 7); x[8] ^= rotl(x[4] + x[0], 9); x[12] ^= rotl(x[8] + x[4], 13); x[0] ^= rotl(x[12] + x[8], 18);
    x[9] ^= rotl(x[5] + x[1], 7); x[13] ^= rotl(x[9] + x[5], 9); x[1] ^= rotl(x[13] + x[9], 13); x[5] ^= rotl(x[1] + x[13], 18);
    x[14] ^= rotl(x[10] + x[6], 7); x[2] ^= rotl(x[14] + x[10], 9); x[6] ^= rotl(x[2] + x[14], 13); x[10] ^= rotl(x[6] + x[2], 18);
    x[3] ^= rotl(x[15] + x[11], 7); x[7] ^= rotl(x[3] + x[15], 9); x[11] ^= rotl(x[7] + x[3], 13); x[15] ^= rotl(x[11] + x[7], 18);
    x[1] ^= rotl(x[0] + x[3], 7); x[2] ^= rotl(x[1] + x[0], 9); x[3] ^= rotl(x[2] + x[1], 13); x[0] ^= rotl(x[3] + x[2], 18);
    x[6] ^= rotl(x[5] + x[4], 7); x[7] ^= rotl(x[6] + x[5], 9); x[4] ^= rotl(x[7] + x[6], 13); x[5] ^= rotl(x[4] + x[7], 18);
    x[11] ^= rotl(x[10] + x[9], 7); x[8] ^= rotl(x[11] + x[10], 9); x[9] ^= rotl(x[8] + x[11], 13); x[10] ^= rotl(x[9] + x[8], 18);
    x[12] ^= rotl(x[15] + x[14], 7); x[13] ^= rotl(x[12] + x[15], 9); x[14] ^= rotl(x[13] + x[12], 13); x[15] ^= rotl(x[14] + x[13], 18);
  }
  for (let i = 0; i < 16; i++) B[i] += x[i];
}

function blockMix(B, Y, r, X, tmp) {
  X.set(B.subarray((2 * r - 1) * 16, 2 * r * 16));
  for (let i = 0; i < 2 * r; i++) {
    for (let j = 0; j < 16; j++) X[j] ^= B[i * 16 + j];
    salsa8(X, tmp);
    Y.set(X, ((i >> 1) + (i & 1 ? r : 0)) * 16);
  }
  B.set(Y);
}

/** Same defaults as Node: N = 16384, r = 8, p = 1. */
export function scryptSync(password, salt, keylen) {
  const N = 16384;
  const r = 8;
  const pw = Buffer.from(password);
  const bytes = pbkdf2(pw, Buffer.from(salt), 128 * r);
  const words = 32 * r;
  const view = new DataView(bytes.buffer);
  const B = new Uint32Array(words);
  for (let i = 0; i < words; i++) B[i] = view.getUint32(i * 4, true);
  const V = new Uint32Array(N * words);
  const Y = new Uint32Array(words);
  const X = new Uint32Array(16);
  const tmp = new Uint32Array(16);
  for (let i = 0; i < N; i++) {
    V.set(B, i * words);
    blockMix(B, Y, r, X, tmp);
  }
  for (let i = 0; i < N; i++) {
    const at = (B[(2 * r - 1) * 16] & (N - 1)) * words;
    for (let k = 0; k < words; k++) B[k] ^= V[at + k];
    blockMix(B, Y, r, X, tmp);
  }
  for (let i = 0; i < words; i++) view.setUint32(i * 4, B[i], true);
  return new Buffer(pbkdf2(pw, bytes, keylen));
}
