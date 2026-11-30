// Browser stand-in for the few parts of Node's Buffer that the server code uses.
const enc = new TextEncoder();
const dec = new TextDecoder();

export class Buffer extends Uint8Array {
  static from(data, encoding = 'utf8') {
    if (typeof data !== 'string') return new Buffer(data);
    if (encoding === 'hex') {
      const out = new Buffer(data.length >> 1);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(data.slice(i * 2, i * 2 + 2), 16);
      return out;
    }
    return new Buffer(enc.encode(data));
  }

  static concat(list) {
    const out = new Buffer(list.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of list) { out.set(b, at); at += b.length; }
    return out;
  }

  toString(encoding = 'utf8') {
    if (encoding === 'hex') return Array.from(this, (b) => b.toString(16).padStart(2, '0')).join('');
    return dec.decode(this);
  }
}
