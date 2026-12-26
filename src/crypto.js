// Web Crypto helpers for Cloudflare Workers (Zero Node.js dependencies)

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toHex(buf) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function toBase64Url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomToken(byteLen = 12) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function sha256Hex(input) {
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(String(input ?? '')));
  return toHex(hash);
}

export async function safeEqual(a, b) {
  const ha = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(a ?? ''))));
  const hb = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(b ?? ''))));
  if (ha.length !== hb.length) return false;
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signSession(secret) {
  const payload = toBase64Url(
    enc.encode(JSON.stringify({ iat: Date.now(), exp: Date.now() + 14 * 24 * 3600 * 1000 }))
  );
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return `${payload}.${toBase64Url(sig)}`;
}

export async function verifySession(token, secret) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const key = await importHmacKey(secret);
  const expected = toBase64Url(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
  if (!(await safeEqual(sig, expected))) return false;
  try {
    const data = JSON.parse(dec.decode(fromBase64Url(payload)));
    return Boolean(data.exp && data.exp > Date.now());
  } catch {
    return false;
  }
}

async function deriveAesKey(secret) {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(secret + '::lumina-aes-v1'));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext, appSecret) {
  const key = await deriveAesKey(appSecret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(String(plaintext)));
  return `${toBase64Url(iv)}.${toBase64Url(ct)}`;
}

export async function decryptSecret(cipher, appSecret) {
  if (!cipher || !cipher.includes('.')) return '';
  const [ivStr, ctStr] = cipher.split('.');
  const key = await deriveAesKey(appSecret);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64Url(ivStr) },
    key,
    fromBase64Url(ctStr)
  );
  return dec.decode(pt);
}

export async function signJwtHs256(payload, secret) {
  const header = toBase64Url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = toBase64Url(enc.encode(JSON.stringify(payload)));
  const input = `${header}.${body}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(input));
  return `${input}.${toBase64Url(sig)}`;
}

export async function verifyJwtHs256(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const key = await importHmacKey(secret);
  const expected = toBase64Url(await crypto.subtle.sign('HMAC', key, enc.encode(`${h}.${b}`)));
  if (!(await safeEqual(s, expected))) return null;
  try {
    const data = JSON.parse(dec.decode(fromBase64Url(b)));
    if (data.exp && Date.now() / 1000 > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

export async function signCallbackToken(data, secret) {
  const payload = toBase64Url(enc.encode(JSON.stringify(data)));
  const key = await importHmacKey(secret + '::oo-cb-v1');
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return `${payload}.${toBase64Url(sig)}`;
}

export async function verifyCallbackToken(token, secret) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const key = await importHmacKey(secret + '::oo-cb-v1');
  const expected = toBase64Url(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
  if (!(await safeEqual(sig, expected))) return null;
  try {
    const data = JSON.parse(dec.decode(fromBase64Url(payload)));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}
