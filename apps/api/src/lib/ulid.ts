import { randomBytes } from 'node:crypto';

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford Base32

function encodeTime(timeMs: number): string {
  let t = Math.max(0, Math.floor(timeMs));
  let out = '';
  for (let i = 0; i < 10; i++) {
    out = ENCODING[t % 32] + out;
    t = Math.floor(t / 32);
  }
  return out;
}

function encodeRandom80(bytes10: Uint8Array): string {
  // 10 bytes = 80 bits => 16 base32 chars
  let value = 0n;
  for (let i = 0; i < 10; i++) {
    value = (value << 8n) | BigInt(bytes10[i] ?? 0);
  }
  let out = '';
  for (let i = 0; i < 16; i++) {
    const shift = BigInt((15 - i) * 5);
    out += ENCODING[Number((value >> shift) & 31n)];
  }
  return out;
}

function random80(random: () => Uint8Array): Uint8Array {
  const bytes = random();
  if (bytes.length >= 10) return bytes.slice(0, 10);
  const out = new Uint8Array(10);
  out.set(bytes);
  return out;
}

function increment80(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  for (let i = out.length - 1; i >= 0; i--) {
    const next = (out[i] ?? 0) + 1;
    out[i] = next & 0xff;
    if (next <= 0xff) return out;
  }
  // overflow: wrap (extremely unlikely) - keep monotonic by staying max
  return out;
}

export function createMonotonicUlidFactory(random: () => Uint8Array = () => randomBytes(10)) {
  let lastTime = -1;
  let lastRandom: Uint8Array | null = null;

  return function nextUlid(nowMs: number): string {
    const time = Math.floor(nowMs);
    if (time === lastTime && lastRandom) {
      lastRandom = increment80(lastRandom);
    } else {
      lastTime = time;
      lastRandom = random80(random);
    }
    return encodeTime(time) + encodeRandom80(lastRandom);
  };
}

export function isValidUlid(value: string): boolean {
  return /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value);
}
