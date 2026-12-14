const fs = require('node:fs');

// Top-10 word frequency, built for speed.
//
// Words of at most 11 letters are encoded as a base-27 number, right-padded
// with zero digits to 11 digits: digit = letter - 96 (a=1 .. z=26). The
// largest key is below 27^11 < 2^53, so every key is an exact integer in a
// Float64, and because the padding digit 0 sorts before every letter, the
// numeric order of the keys is exactly the lexicographic order of the words
// (a word that begins another comes first). That makes tie-breaking at the
// 10th place a plain numeric comparison, with no string materialised.
//
// Short words are counted in a custom open-addressing hash table over typed
// arrays (Float64 keys, Int32 counts), probed by a multiplicative hash of
// both 32-bit halves of the key. The table is sized from the input length
// and doubles if it ever fills past 85%, so it stays correct for any input.
// Words longer than 11 letters (rare, but up to 3000 letters in the tests)
// go through a Map keyed by the word itself, so hash collisions between
// different words can never merge their counts.
//
// Selection finds the 10th-largest count first, then collects only the
// words above it plus the lexicographically smallest words tied at it.

const POW27 = [1, 27, 729, 19683, 531441, 14348907, 387420489, 10460353203,
  282429536481, 7625597484987, 205891132094649, 5559060566555523];

function decodeKey(key) {
  const chars = [];
  for (let i = 10; i >= 0; i--) {
    const p = POW27[i];
    const d = Math.floor(key / p);
    if (d === 0) break;
    chars.push(96 + d);
    key -= d * p;
  }
  return String.fromCharCode(...chars);
}

function solve(buf) {
  const n = buf.length;
  let cap = 4096;
  while (cap < n / 8 && cap < 524288) cap <<= 1;
  let mask = cap - 1;
  let keys = new Float64Array(cap);
  let counts = new Int32Array(cap);
  let used = new Int32Array(cap);
  let usedN = 0;
  const long = new Map();

  let i = 0;
  while (i < n) {
    // Whitespace bytes (space, tab, LF, CR) are all below 'a'; letters are
    // the only other bytes that occur.
    while (i < n && buf[i] < 97) i++;
    if (i >= n) break;
    const start = i;
    let key = 0;
    let len = 0;
    while (i < n && buf[i] >= 97) {
      if (len < 11) key = key * 27 + (buf[i] - 96);
      len++;
      i++;
    }
    if (len <= 11) {
      key *= POW27[11 - len];
      let slot = (Math.imul(key | 0, 2654435761) ^
        Math.imul((key / 4294967296) | 0, 2246822519)) & mask;
      for (;;) {
        const k = keys[slot];
        if (k === key) { counts[slot]++; break; }
        if (k === 0) {
          keys[slot] = key;
          counts[slot] = 1;
          used[usedN++] = slot;
          if (usedN > cap * 0.85) {
            const ncap = cap << 1;
            const nmask = ncap - 1;
            const nkeys = new Float64Array(ncap);
            const ncounts = new Int32Array(ncap);
            const nused = new Int32Array(ncap);
            for (let u = 0; u < usedN; u++) {
              const os = used[u];
              const kk = keys[os];
              let s2 = (Math.imul(kk | 0, 2654435761) ^
                Math.imul((kk / 4294967296) | 0, 2246822519)) & nmask;
              while (nkeys[s2] !== 0) s2 = (s2 + 1) & nmask;
              nkeys[s2] = kk;
              ncounts[s2] = counts[os];
              nused[u] = s2;
            }
            cap = ncap;
            mask = nmask;
            keys = nkeys;
            counts = ncounts;
            used = nused;
          }
          break;
        }
        slot = (slot + 1) & mask;
      }
    } else {
      const w = buf.toString('latin1', start, i);
      long.set(w, (long.get(w) || 0) + 1);
    }
  }

  // Threshold: the 10th-largest count (0 when there are at most 10 words).
  let threshold = 0;
  if (usedN + long.size > 10) {
    const top = [];
    let topMin = Infinity;
    for (let u = 0; u < usedN; u++) {
      const c = counts[used[u]];
      if (top.length < 10) {
        top.push(c);
        if (c < topMin) topMin = c;
      } else if (c > topMin) {
        top[top.indexOf(topMin)] = c;
        topMin = Math.min(...top);
      }
    }
    for (const c of long.values()) {
      if (top.length < 10) {
        top.push(c);
        if (c < topMin) topMin = c;
      } else if (c > topMin) {
        top[top.indexOf(topMin)] = c;
        topMin = Math.min(...top);
      }
    }
    threshold = topMin;
  }

  const cand = []; // [count, word]
  const tieKeys = []; // up to 10 smallest keys tied at the threshold
  for (let u = 0; u < usedN; u++) {
    const s = used[u];
    const c = counts[s];
    if (c > threshold || threshold === 0) {
      cand.push([c, decodeKey(keys[s])]);
    } else if (c === threshold) {
      const k = keys[s];
      if (tieKeys.length < 10) {
        tieKeys.push(k);
        if (tieKeys.length === 10) tieKeys.sort((a, b) => a - b);
      } else if (k < tieKeys[9]) {
        tieKeys[9] = k;
        tieKeys.sort((a, b) => a - b);
      }
    }
  }
  for (const k of tieKeys) cand.push([threshold, decodeKey(k)]);
  for (const [w, c] of long) {
    if (c >= threshold) cand.push([c, w]);
  }
  cand.sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const lines = [];
  const m = Math.min(10, cand.length);
  for (let j = 0; j < m; j++) lines.push(cand[j][1] + ' ' + cand[j][0]);
  return lines.length ? lines.join('\n') + '\n' : '';
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
fs.mkdirSync(outDir, { recursive: true });
for (const name of fs.readdirSync(inDir)) {
  if (!name.endsWith('.in')) continue;
  const buf = fs.readFileSync(inDir + '/' + name);
  const outPath = outDir + '/' + name.slice(0, -3) + '.out';
  fs.writeFileSync(outPath, solve(buf));
  fs.chmodSync(outPath, 0o644);
}
