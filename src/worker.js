// Lumina Drive Workers Edition — Multi-S3 Cloud Drive + Permanent Image Host + Multi-VPS Probe & Offline Download
import {
  randomToken,
  sha256Hex,
  safeEqual,
  signSession,
  verifySession,
  encryptSecret,
  decryptSecret,
  signJwtHs256,
  verifyJwtHs256,
  signCallbackToken,
  verifyCallbackToken,
} from './crypto.js';
import {
  s3ListAllObjects,
  s3HeadObject,
  s3GetObjectText,
  s3CopyObject,
  s3PutObject,
  s3DeleteKeys,
  s3PresignPut,
  s3PresignGet,
  s3TryConfigureCors,
  s3TestConnection,
} from './s3.js';
import { buildInstallScript, normalizeTargetPrefix } from './downloader.js';

const SYSTEM_PREFIX = '_lumina/';
const THUMB_PREFIX = '_lumina/thumbs/';
const KEEP_FILE = '.lumina_keep';
const COOKIE_NAME = 'lumina_session';
const PRESIGN_TTL = 3600;

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'heic']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi', 'flv', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz']);
const DOC_EXTS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'tsv', 'txt', 'md', 'rtf', 'epub',
  'json', 'xml', 'yaml', 'yml', 'js', 'ts', 'jsx', 'tsx', 'py', 'go', 'rs', 'java', 'c',
  'cpp', 'h', 'css', 'html', 'sh', 'sql', 'ini', 'conf', 'log', 'env', 'toml',
]);
const TEXT_PREVIEW_EXTS = new Set([
  'txt', 'md', 'json', 'xml', 'yaml', 'yml', 'csv', 'tsv', 'js', 'ts', 'jsx', 'tsx', 'mjs', 'cjs',
  'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'hpp', 'css', 'scss', 'html', 'htm', 'svg',
  'sh', 'bash', 'zsh', 'sql', 'ini', 'conf', 'log', 'toml', 'dockerfile', 'gitignore',
]);

// Ephemeral short-lived script tokens (also stored in D1 config table so multi-isolate safe!)
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function textResp(body, status = 200, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function parseCookies(req) {
  const hdr = req.headers.get('cookie') || '';
  const out = {};
  for (const part of hdr.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function getBaseUrl(req) {
  const u = new URL(req.url);
  return `${u.protocol}//${u.host}`;
}

function sanitizeKey(raw) {
  if (typeof raw !== 'string') return '';
  let k = raw.replace(/\\/g, '/').replace(/\0/g, '').trim();
  while (k.startsWith('/')) k = k.slice(1);
  return k.split('/').filter((p) => p && p !== '.' && p !== '..').join('/');
}

function sanitizePrefix(raw) {
  const k = sanitizeKey(raw);
  return k ? (k.endsWith('/') ? k : `${k}/`) : '';
}

function baseName(key) {
  const s = String(key || '').replace(/\/+$/, '');
  const idx = s.lastIndexOf('/');
  return idx === -1 ? s : s.slice(idx + 1);
}

function parentDir(key) {
  const s = String(key || '').replace(/\/+$/, '');
  const idx = s.lastIndexOf('/');
  return idx === -1 ? '' : s.slice(0, idx + 1);
}

function getFileExt(name) {
  const base = baseName(name).toLowerCase();
  const idx = base.lastIndexOf('.');
  return idx === -1 ? (base === 'dockerfile' ? 'dockerfile' : '') : base.slice(idx + 1);
}

function classifyFile(name) {
  const ext = getFileExt(name);
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (ext === 'pdf') return 'pdf';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (DOC_EXTS.has(ext)) return 'document';
  return 'other';
}

function isCategoryMatch(name, cat) {
  if (!cat || cat === 'all') return true;
  const t = classifyFile(name);
  if (cat === 'document') return t === 'document' || t === 'pdf';
  return t === cat;
}

function guessContentType(name) {
  const ext = getFileExt(name);
  const map = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp',
    ico: 'image/x-icon', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    m4v: 'video/mp4', mkv: 'video/x-matroska', mp3: 'audio/mpeg', wav: 'audio/wav',
    flac: 'audio/flac', aac: 'audio/aac', m4a: 'audio/mp4', ogg: 'audio/ogg',
    opus: 'audio/opus', pdf: 'application/pdf', json: 'application/json; charset=utf-8',
    txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8',
    html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8', csv: 'text/csv; charset=utf-8',
    xml: 'application/xml; charset=utf-8', zip: 'application/zip',
    '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
  };
  return map[ext] || 'application/octet-stream';
}

async function videoThumbKey(fileKey) {
  return `${THUMB_PREFIX}${await sha256Hex(fileKey)}.jpg`;
}

// ---------------------------------------------------------------------------
// D1 helpers
// ---------------------------------------------------------------------------
async function getConfig(env, key) {
  const row = await env.DB.prepare('SELECT value FROM config WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}

async function setConfig(env, key, value) {
  await env.DB.prepare(
    'INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(key, value).run();
}

async function ensureAgentToken(env) {
  let tok = await getConfig(env, 'agent_token');
  if (!tok) {
    tok = 'agt_' + randomToken(20);
    await setConfig(env, 'agent_token', tok);
  }
  return tok;
}

function getAppSecret(env) {
  return env.SESSION_SECRET || env.AUTH_PASSWORD || 'lumina-default-secret';
}

async function listStoragesRaw(env) {
  const { results } = await env.DB.prepare('SELECT * FROM storages ORDER BY is_default DESC, created_at ASC').all();
  return results || [];
}

async function listStoragesPublic(env) {
  const rows = await listStoragesRaw(env);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    provider: r.provider,
    endpoint: r.endpoint,
    bucket: r.bucket,
    region: r.region,
    accessKeyIdMasked: r.access_key_id ? r.access_key_id.slice(0, 6) + '…' : '',
    urlStyle: r.url_style,
    quotaGb: Number(r.quota_gb || 10),
    isDefault: Boolean(r.is_default),
    createdAt: r.created_at,
  }));
}

async function getStorageById(env, id) {
  let row;
  if (id) {
    row = await env.DB.prepare('SELECT * FROM storages WHERE id = ?').bind(id).first();
  }
  if (!row) {
    row = await env.DB.prepare('SELECT * FROM storages ORDER BY is_default DESC, created_at ASC LIMIT 1').first();
  }
  if (!row) return null;
  const secretAccessKey = await decryptSecret(row.secret_enc, getAppSecret(env));
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    endpoint: row.endpoint,
    bucket: row.bucket,
    region: row.region,
    accessKeyId: row.access_key_id,
    secretAccessKey,
    urlStyle: row.url_style,
    quotaGb: Number(row.quota_gb || 10),
    isDefault: Boolean(row.is_default),
  };
}

async function getStoragesForAgent(env) {
  const rows = await listStoragesRaw(env);
  const out = [];
  for (const r of rows) {
    out.push({
      id: r.id,
      name: r.name,
      provider: r.provider,
      endpoint: r.endpoint,
      bucket: r.bucket,
      region: r.region,
      accessKeyId: r.access_key_id,
      secretAccessKey: await decryptSecret(r.secret_enc, getAppSecret(env)),
      urlStyle: r.url_style,
    });
  }
  return out;
}

async function isAuthed(req, env) {
  if (!env.AUTH_PASSWORD) return true;
  const cookies = parseCookies(req);
  return verifySession(cookies[COOKIE_NAME], getAppSecret(env));
}

async function parseJson(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

async function fetchObjectsSplit(storage) {
  const raw = await s3ListAllObjects(storage);
  const objects = [];
  const thumbs = new Set();
  for (const obj of raw) {
    if (obj.key.startsWith(THUMB_PREFIX) && obj.key.endsWith('.jpg')) {
      thumbs.add(obj.key);
      continue;
    }
    if (obj.key.startsWith(SYSTEM_PREFIX)) continue;
    objects.push(obj);
  }
  return { objects, thumbs };
}

function computeStats(objects, quotaGb) {
  let usedBytes = 0;
  let fileCount = 0;
  const folderSet = new Set();
  for (const obj of objects) {
    if (obj.key.endsWith('/') || baseName(obj.key) === KEEP_FILE) {
      const dir = obj.key.endsWith('/') ? obj.key : obj.key.slice(0, -KEEP_FILE.length);
      if (dir) folderSet.add(dir);
      continue;
    }
    usedBytes += obj.size;
    fileCount += 1;
    const parts = obj.key.split('/');
    for (let i = 1; i < parts.length; i++) folderSet.add(parts.slice(0, i).join('/') + '/');
  }
  return {
    usedBytes,
    quotaGb,
    quotaBytes: quotaGb * 1024 * 1024 * 1024,
    fileCount,
    folderCount: folderSet.size,
  };
}

function buildFolderTree(objects) {
  const set = new Set();
  for (const obj of objects) {
    if (obj.key.endsWith('/')) {
      const p = obj.key.slice(0, -1).split('/');
      for (let i = 1; i <= p.length; i++) set.add(p.slice(0, i).join('/') + '/');
    } else {
      const p = obj.key.split('/');
      for (let i = 1; i < p.length; i++) set.add(p.slice(0, i).join('/') + '/');
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

async function migrateThumbs(storage, thumbs, pairs) {
  const toDel = [];
  for (const [oldKey, newKey] of pairs) {
    const oldT = await videoThumbKey(oldKey);
    if (!thumbs.has(oldT)) continue;
    const newT = await videoThumbKey(newKey);
    try {
      await s3CopyObject(storage, oldT, newT);
      toDel.push(oldT);
    } catch {}
  }
  if (toDel.length) await s3DeleteKeys(storage, toDel).catch(() => {});
}

async function getOnlyOfficeConfig(env) {
  const urlRaw = (await getConfig(env, 'onlyoffice_url')) || env.ONLYOFFICE_URL || '';
  const url = String(urlRaw).trim().replace(/\/+$/, '');
  const encJwt = await getConfig(env, 'onlyoffice_jwt_enc');
  let jwtSecret = env.ONLYOFFICE_JWT_SECRET || '';
  if (encJwt) {
    try {
      jwtSecret = await decryptSecret(encJwt, getAppSecret(env));
    } catch {}
  }
  return {
    enabled: Boolean(url),
    url,
    jwtSecret,
    hasJwt: Boolean(jwtSecret),
  };
}

function onlyOfficeDocType(ext) {
  const e = String(ext || '').toLowerCase();
  if (['xls', 'xlsx', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv'].includes(e)) return 'cell';
  if (['ppt', 'pptx', 'pps', 'ppsx', 'odp'].includes(e)) return 'slide';
  return 'word';
}

// ---------------------------------------------------------------------------
// Auto-initialize D1 Schema (zero-touch for one-click Deploy to Cloudflare)
// ---------------------------------------------------------------------------
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS storages (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL DEFAULT 's3', endpoint TEXT NOT NULL, bucket TEXT NOT NULL, region TEXT NOT NULL DEFAULT 'auto', access_key_id TEXT NOT NULL, secret_enc TEXT NOT NULL, url_style TEXT NOT NULL DEFAULT 'virtual-host', quota_gb REAL NOT NULL DEFAULT 10, is_default INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS stars (storage_id TEXT NOT NULL, file_key TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (storage_id, file_key))`,
  `CREATE TABLE IF NOT EXISTS shares (code TEXT PRIMARY KEY, storage_id TEXT NOT NULL, file_key TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, pass_hash TEXT, expires_at INTEGER, downloads INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS images (code TEXT PRIMARY KEY, storage_id TEXT NOT NULL, file_key TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS nodes (node_id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT, ip TEXT, os TEXT, cpu_cores INTEGER NOT NULL DEFAULT 1, load1 REAL NOT NULL DEFAULT 0, mem_total INTEGER NOT NULL DEFAULT 0, mem_used INTEGER NOT NULL DEFAULT 0, disk_total INTEGER NOT NULL DEFAULT 0, disk_used INTEGER NOT NULL DEFAULT 0, uptime INTEGER NOT NULL DEFAULT 0, aria2_active INTEGER NOT NULL DEFAULT 0, default_storage_id TEXT, target_prefix TEXT, tasks_json TEXT, upload_log TEXT, net_rx_total INTEGER NOT NULL DEFAULT 0, net_tx_total INTEGER NOT NULL DEFAULT 0, net_rx_speed INTEGER NOT NULL DEFAULT 0, net_tx_speed INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS node_cmds (id TEXT PRIMARY KEY, node_id TEXT NOT NULL, cmd_json TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_images_key ON images(storage_id, file_key)`,
  `CREATE INDEX IF NOT EXISTS idx_shares_key ON shares(storage_id, file_key)`,
  `CREATE INDEX IF NOT EXISTS idx_node_cmds_node ON node_cmds(node_id, created_at)`,
];

let schemaInitPromise = null;
async function ensureSchema(db) {
  if (!schemaInitPromise) {
    schemaInitPromise = db
      .batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)))
      .catch((err) => {
        schemaInitPromise = null;
        throw err;
      });
  }
  return schemaInitPromise;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    const m = req.method;

    try {
      if (env.DB && (p.startsWith('/api/') || p.startsWith('/i/') || p.startsWith('/s/'))) {
        await ensureSchema(env.DB);
      }
      // Public ONLYOFFICE save callback (authenticated via HMAC token + optional JWT)
      if (p === '/api/onlyoffice/callback' && m === 'POST') {
        const ct = url.searchParams.get('ct') || '';
        const cbData = await verifyCallbackToken(ct, getAppSecret(env));
        if (!cbData || !cbData.storageId || !cbData.key) {
          return json({ error: 1, message: 'Invalid callback token' }, 403);
        }
        const oo = await getOnlyOfficeConfig(env);
        const body = await parseJson(req);

        if (oo.jwtSecret) {
          const authHdr = req.headers.get('authorization') || '';
          const hdrTok = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
          const verified = (hdrTok && (await verifyJwtHs256(hdrTok, oo.jwtSecret))) ||
            (body.token && (await verifyJwtHs256(body.token, oo.jwtSecret)));
          if (!verified) {
            return json({ error: 1, message: 'JWT verification failed' }, 403);
          }
          const payload = verified.payload || verified;
          if (payload && typeof payload === 'object') {
            Object.assign(body, payload);
          }
        }

        const status = Number(body.status || 0);
        // 2 = Ready for saving, 6 = Force save
        if ((status === 2 || status === 6) && body.url) {
          const storage = await getStorageById(env, cbData.storageId);
          if (!storage) return json({ error: 1, message: 'Storage not found' }, 404);
          const dlResp = await fetch(body.url);
          if (!dlResp.ok) {
            return json({ error: 1, message: `Fetch edited file failed (${dlResp.status})` }, 502);
          }
          const buf = await dlResp.arrayBuffer();
          await s3PutObject(storage, cbData.key, buf, guessContentType(baseName(cbData.key)));
        }
        return json({ error: 0 });
      }

      // Public health
      if (p === '/api/health' && m === 'GET') {
        const storages = await listStoragesRaw(env);
        return json({
          ok: true,
          runtime: 'Cloudflare Workers + D1',
          siteTitle: env.SITE_TITLE || 'Lumina Drive',
          storageCount: storages.length,
        });
      }

      // Public permanent image link -> 302 straight to S3 Bucket inline presigned GET
      if (p.startsWith('/i/') && m === 'GET') {
        const code = decodeURIComponent(p.slice(3));
        const im = await env.DB.prepare('SELECT * FROM images WHERE code = ?').bind(code).first();
        if (!im) return textResp('Image not found', 404);
        const storage = await getStorageById(env, im.storage_id);
        if (!storage) return textResp('Storage not found', 404);
        const signed = await s3PresignGet(storage, im.file_key, {
          download: false,
          filename: im.name,
          contentType: guessContentType(im.name),
          expiresIn: PRESIGN_TTL,
        });
        return new Response(null, {
          status: 302,
          headers: {
            Location: signed,
            'Cache-Control': 'private, max-age=300',
          },
        });
      }

      // Public share page HTML
      if (p.startsWith('/s/') && m === 'GET') {
        const assetUrl = new URL('/share.html', url.origin);
        return env.ASSETS.fetch(new Request(assetUrl.toString()));
      }

      // Public share API
      if (p.startsWith('/api/public/share/')) {
        const rest = p.slice('/api/public/share/'.length).split('/');
        const code = decodeURIComponent(rest[0] || '');
        const sub = rest[1] || '';
        const sh = await env.DB.prepare('SELECT * FROM shares WHERE code = ?').bind(code).first();
        if (!sh) return json({ error: '分享链接不存在或已被取消' }, 404);
        if (sh.expires_at && sh.expires_at <= Date.now()) return json({ error: '分享链接已过期' }, 410);
        const storage = await getStorageById(env, sh.storage_id);
        if (!storage) return json({ error: '存储源不可用' }, 404);

        if (!sub && m === 'GET') {
          const out = {
            ok: true,
            code: sh.code,
            name: sh.name,
            size: sh.size,
            type: classifyFile(sh.name),
            ext: getFileExt(sh.name),
            expiresAt: sh.expires_at,
            downloads: sh.downloads || 0,
            needsPassword: Boolean(sh.pass_hash),
            siteTitle: env.SITE_TITLE || 'Lumina Drive',
          };
          if (!sh.pass_hash) {
            out.previewUrl = await s3PresignGet(storage, sh.file_key, {
              download: false,
              filename: sh.name,
              contentType: guessContentType(sh.name),
            });
            out.downloadUrl = `/api/public/share/${encodeURIComponent(code)}/download`;
            if (out.type === 'video') {
              const tk = await videoThumbKey(sh.file_key);
              try {
                await s3HeadObject(storage, tk);
                out.posterUrl = await s3PresignGet(storage, tk, { download: false, filename: `${sh.name}.jpg`, contentType: 'image/jpeg' });
              } catch {}
            }
          }
          return json(out);
        }

        if (sub === 'unlock' && m === 'POST') {
          const body = await parseJson(req);
          const pw = String(body.password || '').trim();
          if (sh.pass_hash) {
            const h = await sha256Hex(pw);
            if (!(await safeEqual(h, sh.pass_hash))) return json({ error: '提取码不正确' }, 401);
          }
          const previewUrl = await s3PresignGet(storage, sh.file_key, {
            download: false,
            filename: sh.name,
            contentType: guessContentType(sh.name),
          });
          let posterUrl = null;
          if (classifyFile(sh.name) === 'video') {
            const tk = await videoThumbKey(sh.file_key);
            try {
              await s3HeadObject(storage, tk);
              posterUrl = await s3PresignGet(storage, tk, { download: false, filename: `${sh.name}.jpg`, contentType: 'image/jpeg' });
            } catch {}
          }
          const downloadUrl = `/api/public/share/${encodeURIComponent(code)}/download${pw ? `?p=${encodeURIComponent(pw)}` : ''}`;
          return json({ ok: true, previewUrl, posterUrl, downloadUrl });
        }

        if (sub === 'download' && m === 'GET') {
          const pw = String(url.searchParams.get('p') || '').trim();
          if (sh.pass_hash) {
            const h = await sha256Hex(pw);
            if (!(await safeEqual(h, sh.pass_hash))) return textResp('Invalid passcode', 401);
          }
          await env.DB.prepare('UPDATE shares SET downloads = downloads + 1 WHERE code = ?').bind(code).run();
          const signed = await s3PresignGet(storage, sh.file_key, {
            download: true,
            filename: sh.name,
            contentType: guessContentType(sh.name),
          });
          return Response.redirect(signed, 302);
        }
      }

      // VPS Downloader one-click script (token-auth)
      if (p.startsWith('/api/downloader/script/') && m === 'GET') {
        const tok = decodeURIComponent(p.slice('/api/downloader/script/'.length));
        const raw = await getConfig(env, `script_tok:${tok}`);
        if (!raw) {
          return textResp('#!/usr/bin/env bash\necho "[错误] 安装脚本链接已过期或无效，请在 Lumina Drive 重新生成。"\nexit 1\n', 404);
        }
        const entry = JSON.parse(raw);
        if (entry.expiresAt <= Date.now()) {
          await env.DB.prepare('DELETE FROM config WHERE key = ?').bind(`script_tok:${tok}`).run();
          return textResp('#!/usr/bin/env bash\necho "[错误] 安装脚本链接已过期，请重新生成。"\nexit 1\n', 404);
        }
        const agentToken = await ensureAgentToken(env);
        const defStorage = await getStorageById(env, entry.defaultStorageId);
        const script = buildInstallScript({
          serverUrl: getBaseUrl(req),
          agentToken,
          nodeName: entry.nodeName || '',
          defaultStorage: defStorage,
          targetPrefix: entry.targetPrefix || '离线下载',
          rpcPort: entry.rpcPort || 6800,
          rpcSecret: entry.rpcSecret || '',
        });
        return textResp(script, 200, 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' });
      }

      // VPS Probe Agent Heartbeat (Bearer agent_token)
      if (p === '/api/agent/heartbeat' && m === 'POST') {
        const hdr = req.headers.get('authorization') || '';
        const incoming = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
        const expected = await ensureAgentToken(env);
        if (!incoming || !(await safeEqual(incoming, expected))) {
          return json({ error: 'Invalid agent token' }, 401);
        }
        const b = await parseJson(req);
        const nodeId = String(b.nodeId || '').trim().slice(0, 64);
        if (!nodeId) return json({ error: 'nodeId required' }, 400);
        const fallbackIp = (req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
        const reportedIp = String(b.ip || '').trim();
        const validReportedIp = /^[0-9a-fA-F.:]{3,45}$/.test(reportedIp) ? reportedIp : '';
        // Prefer reported IPv4, else fallback IPv4, else reported IPv6, else fallback IPv6
        const isV4 = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s);
        const ip = isV4(validReportedIp) ? validReportedIp : isV4(fallbackIp) ? fallbackIp : (validReportedIp || fallbackIp);
        const now = Date.now();
        await env.DB.prepare(
          `INSERT INTO nodes (node_id, name, hostname, ip, os, cpu_cores, load1, mem_total, mem_used, disk_total, disk_used, uptime, aria2_active, default_storage_id, target_prefix, tasks_json, upload_log, net_rx_total, net_tx_total, net_rx_speed, net_tx_speed, last_seen)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(node_id) DO UPDATE SET
             name=excluded.name, hostname=excluded.hostname, ip=excluded.ip, os=excluded.os,
             cpu_cores=excluded.cpu_cores, load1=excluded.load1, mem_total=excluded.mem_total, mem_used=excluded.mem_used,
             disk_total=excluded.disk_total, disk_used=excluded.disk_used, uptime=excluded.uptime,
             aria2_active=excluded.aria2_active, default_storage_id=excluded.default_storage_id,
             target_prefix=excluded.target_prefix, tasks_json=excluded.tasks_json,
             upload_log=excluded.upload_log,
             net_rx_total=excluded.net_rx_total, net_tx_total=excluded.net_tx_total,
             net_rx_speed=excluded.net_rx_speed, net_tx_speed=excluded.net_tx_speed,
             last_seen=excluded.last_seen`
        ).bind(
          nodeId,
          String(b.name || b.hostname || 'VPS 节点').slice(0, 64),
          String(b.hostname || '').slice(0, 64),
          ip,
          String(b.os || '').slice(0, 80),
          Number(b.cpuCores || 1),
          Number(b.load1 || 0),
          Number(b.memTotal || 0),
          Number(b.memUsed || 0),
          Number(b.diskTotal || 0),
          Number(b.diskUsed || 0),
          Number(b.uptime || 0),
          b.aria2Active ? 1 : 0,
          String(b.defaultStorageId || ''),
          String(b.targetPrefix || '离线下载').slice(0, 80),
          JSON.stringify(Array.isArray(b.tasks) ? b.tasks.slice(0, 40) : []),
          String(b.uploadLog || '').slice(-4000),
          Number(b.netRxTotal || 0),
          Number(b.netTxTotal || 0),
          Number(b.netRxSpeed || 0),
          Number(b.netTxSpeed || 0),
          now
        ).run();

        const { results: cmdRows } = await env.DB.prepare(
          'SELECT id, cmd_json FROM node_cmds WHERE node_id = ? ORDER BY created_at ASC LIMIT 20'
        ).bind(nodeId).all();
        const commands = (cmdRows || []).map((r) => JSON.parse(r.cmd_json));
        if (cmdRows?.length) {
          await env.DB.batch(cmdRows.map((r) => env.DB.prepare('DELETE FROM node_cmds WHERE id = ?').bind(r.id)));
        }
        const storages = await getStoragesForAgent(env);
        return json({ ok: true, commands, storages });
      }

      // Auth endpoints
      if (p === '/api/auth/me' && m === 'GET') {
        const storages = await listStoragesPublic(env);
        return json({
          authenticated: await isAuthed(req, env),
          authRequired: Boolean(env.AUTH_PASSWORD),
          siteTitle: env.SITE_TITLE || 'Lumina Drive',
          region: 'CF Edge · 全球常驻',
          s3Configured: storages.length > 0,
          storages,
        });
      }

      if (p === '/api/auth/login' && m === 'POST') {
        if (!env.AUTH_PASSWORD) return json({ ok: true, authenticated: true });
        const body = await parseJson(req);
        if (!(await safeEqual(String(body.password || ''), env.AUTH_PASSWORD))) {
          return json({ error: '访问密码不正确' }, 401);
        }
        const token = await signSession(getAppSecret(env));
        const secure = url.protocol === 'https:' ? '; Secure' : '';
        return json(
          { ok: true, authenticated: true },
          200,
          { 'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${14 * 24 * 3600}${secure}` }
        );
      }

      if (p === '/api/auth/logout' && m === 'POST') {
        const secure = url.protocol === 'https:' ? '; Secure' : '';
        return json(
          { ok: true },
          200,
          { 'Set-Cookie': `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}` }
        );
      }

      // Everything under /api/* below requires authentication
      if (p.startsWith('/api/')) {
        if (!(await isAuthed(req, env))) {
          return json({ error: '未登录或会话已过期', code: 'UNAUTHORIZED' }, 401);
        }

        // ---------------- Cloudflare R2 1-Token Auto-Connect ----------------
        if (p === '/api/storages/r2-by-token' && m === 'POST') {
          const b = await parseJson(req);
          const cfToken = String(b.cfToken || '').trim();
          const wantBucket = String(b.bucket || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
          const name = String(b.name || '').trim().slice(0, 48);
          const quotaGb = Math.max(0.1, Number(b.quotaGb) || 10);
          const isDefault = Boolean(b.isDefault);
          const allowedHints = new Set(['apac', 'wnam', 'enam', 'weur', 'eeur', 'oc']);
          const rawHint = String(b.locationHint || 'apac').trim().toLowerCase();
          const locationHint = allowedHints.has(rawHint) ? rawHint : 'apac';
          if (!cfToken) return json({ error: '请粘贴 Cloudflare API Token' }, 400);

          const cfFetch = async (path, opts = {}) => {
            const resp = await fetch('https://api.cloudflare.com/client/v4' + path, {
              ...opts,
              headers: {
                Authorization: 'Bearer ' + cfToken,
                'Content-Type': 'application/json',
                'User-Agent': 'LuminaDrive/2.0',
                ...(opts.headers || {}),
              },
            });
            const data = await resp.json().catch(() => ({}));
            return { ok: resp.ok && data.success !== false, status: resp.status, data };
          };

          // 1. Auto-detect Account ID
          const accRes = await cfFetch('/accounts');
          const account = accRes.data?.result?.[0];
          if (!accRes.ok || !account?.id) {
            return json({ error: 'Token 无法读取 Cloudflare 账户信息，请确认 Token 有效且包含 Account / R2 权限' }, 400);
          }
          const aid = account.id;

          // 2. List existing R2 buckets or auto-create requested bucket
          const listRes = await cfFetch(`/accounts/${aid}/r2/buckets`);
          if (!listRes.ok) {
            return json({ error: `读取 R2 Bucket 列表失败（请确认账户已开通 R2 且 Token 含 R2 读写权限）：${JSON.stringify(listRes.data?.errors || listRes.status).slice(0, 160)}` }, 400);
          }
          const buckets = listRes.data?.result?.buckets || [];
          let bucketName = wantBucket;
          if (!bucketName) {
            bucketName = buckets[0]?.name || 'lumina-r2';
          }
          if (!buckets.some((bk) => bk.name === bucketName)) {
            const crRes = await cfFetch(`/accounts/${aid}/r2/buckets`, {
              method: 'POST',
              body: JSON.stringify({ name: bucketName, locationHint }),
            });
            if (!crRes.ok) {
              return json({ error: `自动创建 R2 Bucket (${bucketName}) 失败：${JSON.stringify(crRes.data?.errors || crRes.status).slice(0, 160)}` }, 400);
            }
          }

          // 3. Auto-configure CORS via CF REST API so browser direct upload works immediately
          const corsRes = await cfFetch(`/accounts/${aid}/r2/buckets/${encodeURIComponent(bucketName)}/cors`, {
            method: 'PUT',
            body: JSON.stringify({
              rules: [{
                allowed: { origins: ['*'], methods: ['GET', 'PUT', 'HEAD', 'POST', 'DELETE'], headers: ['*'] },
                exposeHeaders: ['ETag', 'Content-Length', 'Content-Type'],
                maxAgeSeconds: 86400,
              }],
            }),
          });

          // 4. Create R2 S3-compatible credentials (try account-level token first, fallback to user-level)
          let accessKeyId = '';
          let secretAccessKey = '';
          let tokErr = '';
          const tokName = `lumina-r2-${bucketName}-${Date.now().toString(36)}`;

          const tryCreateToken = async (scopePrefix) => {
            const pgRes = await cfFetch(`${scopePrefix}/tokens/permission_groups`);
            if (!pgRes.ok) return { ok: false, err: `pg ${pgRes.status}` };
            const groups = pgRes.data?.result || [];
            const rw = groups.find((g) => g.name === 'Workers R2 Storage Write') ||
              groups.find((g) => /R2 Storage/i.test(g.name) && /Write/i.test(g.name));
            if (!rw) return { ok: false, err: 'missing R2 Write permission group' };
            const cr = await cfFetch(`${scopePrefix}/tokens`, {
              method: 'POST',
              body: JSON.stringify({
                name: tokName,
                policies: [{
                  effect: 'allow',
                  resources: { [`com.cloudflare.api.account.${aid}`]: '*' },
                  permission_groups: [{ id: rw.id }],
                }],
              }),
            });
            if (!cr.ok || !cr.data?.result?.id || !cr.data?.result?.value) {
              return { ok: false, err: JSON.stringify(cr.data?.errors || cr.status).slice(0, 140) };
            }
            const sk = await sha256Hex(cr.data.result.value);
            return { ok: true, accessKeyId: cr.data.result.id, secretAccessKey: sk };
          };

          let created = await tryCreateToken(`/accounts/${aid}`);
          if (!created.ok) {
            tokErr = created.err;
            created = await tryCreateToken('/user');
          }
          if (!created.ok) {
            return json({
              error: `已检测到 Bucket (${bucketName})，但该 Token 没有创建 S3 密钥的权限（${tokErr || created.err}）。请改用手动 S3 AK/SK 模式，或给 Token 补上「API Tokens Write」权限。`,
            }, 400);
          }
          accessKeyId = created.accessKeyId;
          secretAccessKey = created.secretAccessKey;

          // 5. Verify S3 connection (brief retry for R2 edge propagation)
          const endpoint = `https://${aid}.r2.cloudflarestorage.com`;
          const testObj = { endpoint, bucket: bucketName, region: 'auto', accessKeyId, secretAccessKey, urlStyle: 'path' };
          let verified = false;
          let lastErr = '';
          for (let i = 0; i < 4; i++) {
            try {
              await s3TestConnection(testObj);
              verified = true;
              break;
            } catch (e) {
              lastErr = e.message;
              await new Promise((r) => setTimeout(r, 1500));
            }
          }
          if (!verified) {
            return json({ error: `R2 凭证已创建但连通性暂未生效（可能需几秒传播），请稍后重试：${lastErr}` }, 502);
          }

          // 6. Save encrypted S3 credentials in D1 (do NOT persist the master CF API Token!)
          const id = 's' + randomToken(5).toLowerCase().replace(/[^a-z0-9]/g, '');
          const finalName = name || `R2 · ${bucketName}`;
          const existingCount = (await listStoragesRaw(env)).length;
          const makeDef = isDefault || existingCount === 0 ? 1 : 0;
          if (makeDef) await env.DB.prepare('UPDATE storages SET is_default = 0').run();
          const secretEnc = await encryptSecret(secretAccessKey, getAppSecret(env));
          await env.DB.prepare(
            `INSERT INTO storages (id, name, provider, endpoint, bucket, region, access_key_id, secret_enc, url_style, quota_gb, is_default, created_at)
             VALUES (?, ?, 'r2', ?, ?, 'auto', ?, ?, 'path', ?, ?, ?)`
          ).bind(id, finalName, endpoint, bucketName, accessKeyId, secretEnc, quotaGb, makeDef, Date.now()).run();

          return json({
            ok: true,
            id,
            name: finalName,
            bucket: bucketName,
            endpoint,
            corsOk: Boolean(corsRes.ok),
          });
        }

        // ---------------- Storage Sources CRUD ----------------
        if (p === '/api/storages' && m === 'GET') {
          return json({ ok: true, storages: await listStoragesPublic(env) });
        }

        if (p === '/api/storages' && m === 'POST') {
          const b = await parseJson(req);
          const name = String(b.name || '').trim().slice(0, 48);
          const provider = String(b.provider || 's3').trim();
          const endpoint = String(b.endpoint || '').trim().replace(/\/+$/, '');
          const bucket = String(b.bucket || '').trim();
          const region = String(b.region || 'auto').trim() || 'auto';
          const accessKeyId = String(b.accessKeyId || '').trim();
          const secretAccessKey = String(b.secretAccessKey || '').trim();
          const urlStyle = b.urlStyle === 'path' ? 'path' : 'virtual-host';
          const quotaGb = Math.max(0.1, Number(b.quotaGb) || 10);
          const isDefault = Boolean(b.isDefault);

          if (!name || !endpoint || !bucket || !accessKeyId || !secretAccessKey) {
            return json({ error: '请填写完整的存储源信息（名称、Endpoint、Bucket、AK、SK）' }, 400);
          }
          if (!/^https?:\/\//i.test(endpoint)) {
            return json({ error: 'Endpoint 必须以 https:// 或 http:// 开头' }, 400);
          }

          const testObj = { endpoint, bucket, region, accessKeyId, secretAccessKey, urlStyle };
          await s3TestConnection(testObj);
          const corsOk = await s3TryConfigureCors(testObj, ['*']);

          const id = 's' + randomToken(5).toLowerCase().replace(/[^a-z0-9]/g, '');
          const existingCount = (await listStoragesRaw(env)).length;
          const makeDef = isDefault || existingCount === 0 ? 1 : 0;
          if (makeDef) {
            await env.DB.prepare('UPDATE storages SET is_default = 0').run();
          }
          const secretEnc = await encryptSecret(secretAccessKey, getAppSecret(env));
          await env.DB.prepare(
            `INSERT INTO storages (id, name, provider, endpoint, bucket, region, access_key_id, secret_enc, url_style, quota_gb, is_default, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(id, name, provider, endpoint, bucket, region, accessKeyId, secretEnc, urlStyle, quotaGb, makeDef, Date.now()).run();

          return json({ ok: true, id, corsOk });
        }

        if (p.startsWith('/api/storages/') && m === 'POST' && p.endsWith('/test')) {
          const id = decodeURIComponent(p.split('/')[3] || '');
          const storage = await getStorageById(env, id);
          if (!storage) return json({ error: '存储源不存在' }, 404);
          await s3TestConnection(storage);
          const corsOk = await s3TryConfigureCors(storage, ['*']);
          return json({ ok: true, corsOk });
        }

        if (p.startsWith('/api/storages/') && m === 'POST' && p.endsWith('/default')) {
          const id = decodeURIComponent(p.split('/')[3] || '');
          await env.DB.batch([
            env.DB.prepare('UPDATE storages SET is_default = 0'),
            env.DB.prepare('UPDATE storages SET is_default = 1 WHERE id = ?').bind(id),
          ]);
          return json({ ok: true });
        }

        if (p.startsWith('/api/storages/') && m === 'POST' && p.endsWith('/rename')) {
          const id = decodeURIComponent(p.split('/')[3] || '');
          const b = await parseJson(req);
          const name = String(b.name || '').trim().slice(0, 48);
          if (!name) return json({ error: '请输入有效的备注名称' }, 400);
          await env.DB.prepare('UPDATE storages SET name = ? WHERE id = ?').bind(name, id).run();
          return json({ ok: true, id, name });
        }

        if (p.startsWith('/api/storages/') && m === 'DELETE') {
          const id = decodeURIComponent(p.slice('/api/storages/'.length));
          await env.DB.batch([
            env.DB.prepare('DELETE FROM storages WHERE id = ?').bind(id),
            env.DB.prepare('DELETE FROM stars WHERE storage_id = ?').bind(id),
            env.DB.prepare('DELETE FROM shares WHERE storage_id = ?').bind(id),
            env.DB.prepare('DELETE FROM images WHERE storage_id = ?').bind(id),
          ]);
          return json({ ok: true });
        }

        // ---------------- Active Storage Helper ----------------
        const resolveStorage = async (idHint) => {
          const st = await getStorageById(env, idHint || url.searchParams.get('storageId') || '');
          if (!st) throw new Error('尚未配置任何 S3 存储源，请先在「存储 / 设置」中添加');
          return st;
        };

        // ---------------- Files API ----------------
        if (p === '/api/files' && m === 'GET') {
          const storage = await resolveStorage();
          const prefix = sanitizePrefix(url.searchParams.get('prefix') || '');
          const category = url.searchParams.get('category') || 'all';
          const q = (url.searchParams.get('q') || '').trim().toLowerCase();
          const sort = url.searchParams.get('sort') || 'name';
          const order = url.searchParams.get('order') === 'desc' ? -1 : 1;

          const [{ objects, thumbs }, starRows] = await Promise.all([
            fetchObjectsSplit(storage),
            env.DB.prepare('SELECT file_key FROM stars WHERE storage_id = ?').bind(storage.id).all(),
          ]);
          const starSet = new Set((starRows.results || []).map((r) => r.file_key));
          const stats = computeStats(objects, storage.quotaGb);

          const foldersMap = new Map();
          const files = [];
          const isFlat = Boolean(q) || (category && category !== 'all');

          for (const obj of objects) {
            const isMarker = obj.key.endsWith('/') || baseName(obj.key) === KEEP_FILE;
            if (isFlat) {
              if (isMarker) continue;
              const name = baseName(obj.key);
              if (category === 'starred' && !starSet.has(obj.key)) continue;
              if (category !== 'starred' && category !== 'all' && !isCategoryMatch(name, category)) continue;
              if (q && !name.toLowerCase().includes(q) && !obj.key.toLowerCase().includes(q)) continue;
              files.push({
                key: obj.key, name, dir: parentDir(obj.key), size: obj.size, lastModified: obj.lastModified,
                type: classifyFile(name), ext: getFileExt(name),
                canTextPreview: TEXT_PREVIEW_EXTS.has(getFileExt(name)),
                starred: starSet.has(obj.key),
              });
              continue;
            }
            if (prefix && !obj.key.startsWith(prefix)) continue;
            const rel = prefix ? obj.key.slice(prefix.length) : obj.key;
            if (!rel) continue;
            const slashIdx = rel.indexOf('/');
            if (slashIdx !== -1) {
              const fn = rel.slice(0, slashIdx);
              const fk = `${prefix}${fn}/`;
              if (!foldersMap.has(fk)) foldersMap.set(fk, { key: fk, name: fn, lastModified: obj.lastModified, itemCount: 0, totalSize: 0 });
              const f = foldersMap.get(fk);
              if (!isMarker) { f.itemCount += 1; f.totalSize += obj.size; }
              if (obj.lastModified > f.lastModified) f.lastModified = obj.lastModified;
            } else if (!isMarker) {
              files.push({
                key: obj.key, name: rel, dir: prefix, size: obj.size, lastModified: obj.lastModified,
                type: classifyFile(rel), ext: getFileExt(rel),
                canTextPreview: TEXT_PREVIEW_EXTS.has(getFileExt(rel)),
                starred: starSet.has(obj.key),
              });
            }
          }

          const folders = Array.from(foldersMap.values());
          folders.sort((a, b) => sort === 'date' ? a.lastModified.localeCompare(b.lastModified) * order : sort === 'size' ? (a.totalSize - b.totalSize) * order : a.name.localeCompare(b.name, 'zh-CN') * order);
          files.sort((a, b) => sort === 'date' ? a.lastModified.localeCompare(b.lastModified) * order : sort === 'size' ? (a.size - b.size) * order : a.name.localeCompare(b.name, 'zh-CN') * order);

          await Promise.all(files.map(async (f) => {
            if (f.type === 'image' && f.size <= 25 * 1024 * 1024) {
              f.thumbUrl = await s3PresignGet(storage, f.key, { download: false, filename: f.name, contentType: guessContentType(f.name) });
            } else if (f.type === 'video') {
              const tk = await videoThumbKey(f.key);
              if (thumbs.has(tk)) {
                f.thumbUrl = await s3PresignGet(storage, tk, { download: false, filename: `${f.name}.jpg`, contentType: 'image/jpeg' });
              }
            }
          }));

          return json({
            storageId: storage.id,
            storageName: storage.name,
            prefix, folders, files, stats,
            corsConfigured: true,
          });
        }

        if (p === '/api/folders' && m === 'GET') {
          const storage = await resolveStorage();
          const { objects } = await fetchObjectsSplit(storage);
          return json({ folders: buildFolderTree(objects) });
        }

        if (p === '/api/folders' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const parent = sanitizePrefix(b.prefix || '');
          const name = String(b.name || '').trim().replace(/[\\/]/g, '');
          if (!name || name === '.' || name === '..') return json({ error: '请输入有效的文件夹名称' }, 400);
          const fk = `${parent}${name}/`;
          await s3PutObject(storage, `${fk}${KEEP_FILE}`, new Uint8Array(0), 'application/octet-stream');
          return json({ ok: true, key: fk, name });
        }

        if (p === '/api/files/presign-upload' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const prefix = sanitizePrefix(b.prefix || '');
          const fn = baseName(String(b.name || '').replace(/\\/g, '/'));
          if (!fn || fn === KEEP_FILE) return json({ error: '无效的文件名' }, 400);
          const key = sanitizeKey(`${prefix}${fn}`);
          if (key.startsWith(SYSTEM_PREFIX)) return json({ error: '系统保留路径' }, 400);
          const contentType = String(b.contentType || '') || guessContentType(fn);
          const uploadUrl = await s3PresignPut(storage, key, contentType, PRESIGN_TTL);
          return json({ ok: true, key, url: uploadUrl, contentType, corsConfigured: true });
        }

        if (p === '/api/files/upload-complete' && m === 'POST') {
          return json({ ok: true });
        }

        if (p === '/api/files/redirect' && m === 'GET') {
          const storage = await resolveStorage();
          const key = sanitizeKey(url.searchParams.get('key') || '');
          if (!key || key.startsWith(SYSTEM_PREFIX)) return textResp('Invalid key', 400);
          const dl = url.searchParams.get('dl') === '1';
          const signed = await s3PresignGet(storage, key, {
            download: dl,
            filename: baseName(key),
            contentType: guessContentType(baseName(key)),
          });
          return Response.redirect(signed, 302);
        }

        if (p === '/api/files/presign-get' && m === 'GET') {
          const storage = await resolveStorage();
          const key = sanitizeKey(url.searchParams.get('key') || '');
          if (!key || key.startsWith(SYSTEM_PREFIX)) return json({ error: '无效路径' }, 400);
          const dl = url.searchParams.get('dl') === '1';
          const filename = baseName(key);
          const contentType = guessContentType(filename);
          const signed = await s3PresignGet(storage, key, {
            download: dl,
            filename,
            contentType,
            expiresIn: PRESIGN_TTL,
          });
          return json({ ok: true, url: signed, filename, contentType, expiresIn: PRESIGN_TTL });
        }

        if (p === '/api/files/text' && m === 'GET') {
          const storage = await resolveStorage();
          const key = sanitizeKey(url.searchParams.get('key') || '');
          if (!key || key.startsWith(SYSTEM_PREFIX)) return json({ error: '无效路径' }, 400);
          const data = await s3GetObjectText(storage, key);
          return json({ ok: true, ...data });
        }

        if (p === '/api/files/star' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const key = sanitizeKey(b.key || '');
          const exists = await env.DB.prepare('SELECT 1 FROM stars WHERE storage_id = ? AND file_key = ?').bind(storage.id, key).first();
          if (exists) {
            await env.DB.prepare('DELETE FROM stars WHERE storage_id = ? AND file_key = ?').bind(storage.id, key).run();
            return json({ ok: true, key, starred: false });
          }
          await env.DB.prepare('INSERT INTO stars (storage_id, file_key, created_at) VALUES (?, ?, ?)').bind(storage.id, key, Date.now()).run();
          return json({ ok: true, key, starred: true });
        }

        if (p === '/api/files/rename' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const rawKey = String(b.key || '');
          const isFolder = Boolean(b.isFolder) || rawKey.endsWith('/');
          const newName = String(b.newName || '').trim().replace(/[\\/]/g, '');
          if (!newName || newName === '.' || newName === '..') return json({ error: '名称无效' }, 400);

          if (isFolder) {
            const oldPrefix = sanitizePrefix(rawKey);
            const newPrefix = `${parentDir(oldPrefix)}${newName}/`;
            if (newPrefix === oldPrefix) return json({ ok: true, key: newPrefix });
            const { objects, thumbs } = await fetchObjectsSplit(storage);
            const targets = objects.filter((o) => o.key.startsWith(oldPrefix));
            const pairs = [];
            for (const o of targets) {
              const dest = `${newPrefix}${o.key.slice(oldPrefix.length)}`;
              await s3CopyObject(storage, o.key, dest);
              pairs.push([o.key, dest]);
            }
            await s3DeleteKeys(storage, targets.map((o) => o.key));
            await migrateThumbs(storage, thumbs, pairs);
            const stmts = [];
            for (const [ok, nk] of pairs) {
              stmts.push(env.DB.prepare('UPDATE stars SET file_key = ? WHERE storage_id = ? AND file_key = ?').bind(nk, storage.id, ok));
              stmts.push(env.DB.prepare('UPDATE shares SET file_key = ? WHERE storage_id = ? AND file_key = ?').bind(nk, storage.id, ok));
              stmts.push(env.DB.prepare('UPDATE images SET file_key = ? WHERE storage_id = ? AND file_key = ?').bind(nk, storage.id, ok));
            }
            if (stmts.length) await env.DB.batch(stmts);
            return json({ ok: true, key: newPrefix });
          }

          const oldKey = sanitizeKey(rawKey);
          const newKey = `${parentDir(oldKey)}${newName}`;
          if (newKey === oldKey) return json({ ok: true, key: newKey });
          const { thumbs } = await fetchObjectsSplit(storage);
          await s3CopyObject(storage, oldKey, newKey);
          await s3DeleteKeys(storage, [oldKey]);
          await migrateThumbs(storage, thumbs, [[oldKey, newKey]]);
          await env.DB.batch([
            env.DB.prepare('UPDATE stars SET file_key = ? WHERE storage_id = ? AND file_key = ?').bind(newKey, storage.id, oldKey),
            env.DB.prepare('UPDATE shares SET file_key = ?, name = ? WHERE storage_id = ? AND file_key = ?').bind(newKey, newName, storage.id, oldKey),
            env.DB.prepare('UPDATE images SET file_key = ?, name = ? WHERE storage_id = ? AND file_key = ?').bind(newKey, newName, storage.id, oldKey),
          ]);
          return json({ ok: true, key: newKey });
        }

        if (p === '/api/files/move' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const items = Array.isArray(b.items) ? b.items : [];
          const targetPrefix = sanitizePrefix(b.targetPrefix || '');
          const { objects, thumbs } = await fetchObjectsSplit(storage);
          const pairs = [];
          const toDel = [];

          for (const item of items) {
            const isFolder = Boolean(item.isFolder) || String(item.key || '').endsWith('/');
            if (isFolder) {
              const oldP = sanitizePrefix(item.key || '');
              if (!oldP || targetPrefix.startsWith(oldP)) return json({ error: '不能移动到自身或子目录' }, 400);
              const newP = `${targetPrefix}${baseName(oldP)}/`;
              if (newP === oldP) continue;
              for (const o of objects.filter((x) => x.key.startsWith(oldP))) {
                const dest = `${newP}${o.key.slice(oldP.length)}`;
                await s3CopyObject(storage, o.key, dest);
                toDel.push(o.key);
                pairs.push([o.key, dest]);
              }
            } else {
              const oldK = sanitizeKey(item.key || '');
              const newK = `${targetPrefix}${baseName(oldK)}`;
              if (!oldK || newK === oldK) continue;
              await s3CopyObject(storage, oldK, newK);
              toDel.push(oldK);
              pairs.push([oldK, newK]);
            }
          }
          if (toDel.length) {
            await s3DeleteKeys(storage, toDel);
            await migrateThumbs(storage, thumbs, pairs);
            const stmts = [];
            for (const [ok, nk] of pairs) {
              stmts.push(env.DB.prepare('UPDATE stars SET file_key = ? WHERE storage_id = ? AND file_key = ?').bind(nk, storage.id, ok));
              stmts.push(env.DB.prepare('UPDATE shares SET file_key = ? WHERE storage_id = ? AND file_key = ?').bind(nk, storage.id, ok));
              stmts.push(env.DB.prepare('UPDATE images SET file_key = ? WHERE storage_id = ? AND file_key = ?').bind(nk, storage.id, ok));
            }
            if (stmts.length) await env.DB.batch(stmts);
          }
          return json({ ok: true, moved: pairs.length });
        }

        if (p === '/api/files/delete' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const items = Array.isArray(b.items) ? b.items : [];
          const { objects, thumbs } = await fetchObjectsSplit(storage);
          const delSet = new Set();
          for (const item of items) {
            if (item.isFolder || String(item.key || '').endsWith('/')) {
              const pref = sanitizePrefix(item.key || '');
              for (const o of objects) if (o.key.startsWith(pref)) delSet.add(o.key);
            } else {
              const k = sanitizeKey(item.key || '');
              if (k) delSet.add(k);
            }
          }
          const keys = Array.from(delSet);
          if (keys.length) {
            const thumbDels = [];
            for (const k of keys) {
              const tk = await videoThumbKey(k);
              if (thumbs.has(tk)) thumbDels.push(tk);
            }
            await s3DeleteKeys(storage, [...keys, ...thumbDels]);
            const stmts = [];
            for (const k of keys) {
              stmts.push(env.DB.prepare('DELETE FROM stars WHERE storage_id = ? AND file_key = ?').bind(storage.id, k));
              stmts.push(env.DB.prepare('DELETE FROM shares WHERE storage_id = ? AND file_key = ?').bind(storage.id, k));
              stmts.push(env.DB.prepare('DELETE FROM images WHERE storage_id = ? AND file_key = ?').bind(storage.id, k));
            }
            await env.DB.batch(stmts);
          }
          return json({ ok: true, deleted: keys.length });
        }

        // ---------------- Shares API ----------------
        if (p === '/api/shares' && m === 'GET') {
          const { results } = await env.DB.prepare(
            'SELECT s.*, st.name AS storage_name FROM shares s LEFT JOIN storages st ON s.storage_id = st.id ORDER BY s.created_at DESC'
          ).all();
          const now = Date.now();
          return json({
            shares: (results || []).map((r) => ({
              code: r.code, storageId: r.storage_id, storageName: r.storage_name || '',
              key: r.file_key, name: r.name, size: r.size, type: classifyFile(r.name),
              hasPassword: Boolean(r.pass_hash), createdAt: r.created_at,
              expiresAt: r.expires_at, expired: Boolean(r.expires_at && r.expires_at <= now),
              downloads: r.downloads || 0,
            })),
          });
        }

        if (p === '/api/shares' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const key = sanitizeKey(b.key || '');
          const head = await s3HeadObject(storage, key);
          const name = baseName(key);
          const code = randomToken(5);
          const expireDays = Number(b.expireDays || 0);
          const pw = String(b.password || '').trim();
          const expiresAt = expireDays > 0 ? Date.now() + expireDays * 86400 * 1000 : null;
          const passHash = pw ? await sha256Hex(pw) : null;
          await env.DB.prepare(
            'INSERT INTO shares (code, storage_id, file_key, name, size, pass_hash, expires_at, downloads, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
          ).bind(code, storage.id, key, name, head.size, passHash, expiresAt, Date.now()).run();
          return json({ ok: true, code, url: `/s/${code}`, name, hasPassword: Boolean(passHash), expiresAt });
        }

        if (p.startsWith('/api/shares/') && m === 'DELETE') {
          const code = decodeURIComponent(p.slice('/api/shares/'.length));
          await env.DB.prepare('DELETE FROM shares WHERE code = ?').bind(code).run();
          return json({ ok: true });
        }

        // ---------------- Image Host API ----------------
        if (p === '/api/imagehost' && m === 'GET') {
          const { results } = await env.DB.prepare(
            'SELECT i.*, st.name AS storage_name FROM images i LEFT JOIN storages st ON i.storage_id = st.id ORDER BY i.created_at DESC'
          ).all();
          return json({
            ok: true,
            images: (results || []).map((r) => ({
              code: r.code, storageId: r.storage_id, storageName: r.storage_name || '',
              key: r.file_key, name: r.name, size: r.size, createdAt: r.created_at,
              url: `/i/${r.code}`,
            })),
          });
        }

        if (p === '/api/imagehost' && m === 'POST') {
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const key = sanitizeKey(b.key || '');
          const name = baseName(key);
          if (classifyFile(name) !== 'image') return json({ error: '仅支持图片文件生成图床外链' }, 400);
          const existing = await env.DB.prepare(
            'SELECT code, name FROM images WHERE storage_id = ? AND file_key = ?'
          ).bind(storage.id, key).first();
          if (existing) return json({ ok: true, code: existing.code, name: existing.name, reused: true, url: `/i/${existing.code}` });
          const head = await s3HeadObject(storage, key);
          const code = randomToken(6);
          await env.DB.prepare(
            'INSERT INTO images (code, storage_id, file_key, name, size, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).bind(code, storage.id, key, name, head.size, Date.now()).run();
          return json({ ok: true, code, name, reused: false, url: `/i/${code}` });
        }

        if (p.startsWith('/api/imagehost/') && m === 'DELETE') {
          const code = decodeURIComponent(p.slice('/api/imagehost/'.length));
          await env.DB.prepare('DELETE FROM images WHERE code = ?').bind(code).run();
          return json({ ok: true });
        }

        // ---------------- Downloader & Multi-VPS Offline API ----------------
        if (p === '/api/downloader/info' && m === 'GET') {
          const storages = await listStoragesPublic(env);
          const def = storages[0] || null;
          return json({
            ok: true,
            storages,
            defaultStorageId: def?.id || '',
            defaultPrefix: '离线下载',
            defaultRpcPort: 6800,
            suggestedRpcSecret: 'lum_' + randomToken(8).replace(/[^a-zA-Z0-9]/g, '').slice(0, 14),
          });
        }

        if (p === '/api/downloader/create-script-token' && m === 'POST') {
          const b = await parseJson(req);
          const targetPrefix = normalizeTargetPrefix(b.targetPrefix ?? '离线下载');
          const rpcPort = Math.min(65535, Math.max(1024, Number(b.rpcPort) || 6800));
          const rpcSecret = String(b.rpcSecret || '').trim() || `lum_${randomToken(8).replace(/[^a-zA-Z0-9]/g, '').slice(0, 14)}`;
          const nodeName = String(b.nodeName || '').trim().slice(0, 48);
          const defaultStorageId = String(b.defaultStorageId || '').trim();
          const tok = randomToken(18);
          const expiresAt = Date.now() + 15 * 60 * 1000;
          await ensureAgentToken(env);
          await setConfig(env, `script_tok:${tok}`, JSON.stringify({ targetPrefix, rpcPort, rpcSecret, nodeName, defaultStorageId, expiresAt }));
          const scriptUrl = `${getBaseUrl(req)}/api/downloader/script/${tok}`;
          return json({
            ok: true,
            scriptUrl,
            curlCommand: `curl -fsSL "${scriptUrl}" | sudo bash`,
            expiresAt, targetPrefix, rpcPort, rpcSecret, nodeName,
          });
        }

        if (p === '/api/offline/status' && m === 'GET') {
          const { results } = await env.DB.prepare('SELECT * FROM nodes ORDER BY last_seen DESC').all();
          const now = Date.now();
          const nodes = (results || []).map((n) => ({
            nodeId: n.node_id,
            name: n.name,
            hostname: n.hostname,
            ip: n.ip,
            os: n.os,
            cpuCores: n.cpu_cores,
            load1: n.load1,
            memTotal: n.mem_total,
            memUsed: n.mem_used,
            diskTotal: n.disk_total,
            diskUsed: n.disk_used,
            netRxTotal: n.net_rx_total || 0,
            netTxTotal: n.net_tx_total || 0,
            netRxSpeed: n.net_rx_speed || 0,
            netTxSpeed: n.net_tx_speed || 0,
            uptime: n.uptime,
            aria2Active: Boolean(n.aria2_active),
            defaultStorageId: n.default_storage_id,
            targetPrefix: n.target_prefix,
            tasks: JSON.parse(n.tasks_json || '[]'),
            uploadLog: n.upload_log || '',
            lastSeen: n.last_seen,
            online: now - n.last_seen < 25 * 1000,
            secondsAgo: Math.max(0, Math.floor((now - n.last_seen) / 1000)),
          }));
          nodes.sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen);
          return json({ ok: true, nodes, storages: await listStoragesPublic(env) });
        }

        if (p === '/api/offline/add' && m === 'POST') {
          const b = await parseJson(req);
          const now = Date.now();
          let nodeId = String(b.nodeId || '').trim();
          if (!nodeId) {
            const first = await env.DB.prepare('SELECT node_id FROM nodes WHERE last_seen > ? ORDER BY last_seen DESC LIMIT 1').bind(now - 25000).first();
            if (!first) return json({ error: '当前没有在线的下载节点' }, 400);
            nodeId = first.node_id;
          }
          const storage = await resolveStorage(b.storageId);
          const prefix = normalizeTargetPrefix(b.prefix ?? '离线下载');
          const rawUris = Array.isArray(b.uris) ? b.uris : String(b.uris || '').split(/\r?\n/);
          const uris = rawUris.map((u) => String(u || '').trim()).filter((u) => /^(magnet:\?|https?:\/\/)/i.test(u));
          if (!uris.length) return json({ error: '请输入有效的磁力链接（magnet:?）或 HTTP/HTTPS 链接' }, 400);

          const stmts = uris.slice(0, 20).map((uri) => {
            const cmd = {
              type: 'addUri',
              uri,
              storageId: storage.id,
              storageName: storage.name,
              bucket: storage.bucket,
              prefix,
            };
            return env.DB.prepare('INSERT INTO node_cmds (id, node_id, cmd_json, created_at) VALUES (?, ?, ?, ?)').bind(randomToken(8), nodeId, JSON.stringify(cmd), now);
          });
          await env.DB.batch(stmts);
          return json({ ok: true, queued: stmts.length, nodeId, storageName: storage.name, prefix });
        }

        if (p === '/api/onlyoffice/config' && m === 'GET') {
          const oo = await getOnlyOfficeConfig(env);
          return json({ ok: true, enabled: oo.enabled, url: oo.url, hasJwt: oo.hasJwt });
        }

        if (p === '/api/onlyoffice/config' && m === 'POST') {
          const b = await parseJson(req);
          const rawUrl = String(b.url || '').trim().replace(/\/+$/, '');
          if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
            return json({ error: '请输入以 https:// 或 http:// 开头的 ONLYOFFICE 地址' }, 400);
          }
          await setConfig(env, 'onlyoffice_url', rawUrl);
          if (b.clearJwt) {
            await setConfig(env, 'onlyoffice_jwt_enc', '');
          } else if (typeof b.jwtSecret === 'string' && b.jwtSecret.trim()) {
            await setConfig(env, 'onlyoffice_jwt_enc', await encryptSecret(b.jwtSecret.trim(), getAppSecret(env)));
          }
          const oo = await getOnlyOfficeConfig(env);
          return json({ ok: true, enabled: oo.enabled, url: oo.url, hasJwt: oo.hasJwt });
        }

        if (p === '/api/onlyoffice/test' && m === 'POST') {
          const b = await parseJson(req);
          const oo = await getOnlyOfficeConfig(env);
          const testUrl = String(b.url || oo.url || '').trim().replace(/\/+$/, '');
          if (!testUrl || !/^https?:\/\//i.test(testUrl)) {
            return json({ error: '请先填写有效的 ONLYOFFICE 服务地址' }, 400);
          }
          try {
            const resp = await fetch(`${testUrl}/healthcheck`, { method: 'GET' });
            const txt = (await resp.text()).trim();
            const ok = resp.ok && txt.toLowerCase() === 'true';
            return json({ ok, status: resp.status, result: txt.slice(0, 80) });
          } catch (err) {
            return json({ ok: false, error: err.message || '无法连接 ONLYOFFICE 服务' }, 502);
          }
        }

        if (p === '/api/onlyoffice/editor-config' && m === 'POST') {
          const oo = await getOnlyOfficeConfig(env);
          if (!oo.enabled) {
            return json({ error: '尚未配置 ONLYOFFICE Document Server，请先在设置中填写服务地址' }, 400);
          }
          const b = await parseJson(req);
          const storage = await resolveStorage(b.storageId);
          const key = sanitizeKey(b.key || '');
          if (!key || key.startsWith(SYSTEM_PREFIX)) {
            return json({ error: '无效文件路径' }, 400);
          }
          const filename = baseName(key);
          const ext = getFileExt(filename);
          const head = await s3HeadObject(storage, key).catch(() => ({}));
          const docKeyRaw = `${storage.id}:${key}:${head.etag || ''}:${head.size || ''}:${head.lastModified || ''}`;
          const docKey = (await sha256Hex(docKeyRaw)).slice(0, 32);

          const fileUrl = await s3PresignGet(storage, key, {
            download: false,
            filename,
            contentType: guessContentType(filename),
            expiresIn: 6 * 3600,
          });
          const cbToken = await signCallbackToken(
            { storageId: storage.id, key, exp: Date.now() + 6 * 3600 * 1000 },
            getAppSecret(env)
          );
          const callbackUrl = `${getBaseUrl(req)}/api/onlyoffice/callback?ct=${encodeURIComponent(cbToken)}`;

          const config = {
            documentType: onlyOfficeDocType(ext),
            type: 'desktop',
            width: '100%',
            height: '100%',
            document: {
              fileType: ext,
              key: docKey,
              title: filename,
              url: fileUrl,
              permissions: {
                edit: true,
                download: true,
                print: true,
                comment: true,
              },
            },
            editorConfig: {
              mode: 'edit',
              lang: 'zh-CN',
              callbackUrl,
              user: { id: 'admin', name: 'Lumina User' },
              customization: {
                autosave: true,
                forcesave: true,
                compactHeader: true,
              },
            },
          };

          if (oo.jwtSecret) {
            config.token = await signJwtHs256(config, oo.jwtSecret);
          }

          return json({
            ok: true,
            onlyofficeUrl: oo.url,
            apiJsUrl: `${oo.url}/web-apps/apps/api/documents/api.js`,
            config,
          });
        }

        if (p === '/api/offline/extract' && m === 'POST') {
          const b = await parseJson(req);
          const nodeId = String(b.nodeId || '').trim();
          const key = sanitizeKey(b.key || '');
          if (!nodeId || !key || key.startsWith(SYSTEM_PREFIX)) {
            return json({ error: '请选择在线节点并指定有效压缩包' }, 400);
          }
          const ext = getFileExt(key);
          if (!ARCHIVE_EXTS.has(ext)) {
            return json({ error: `暂不支持解压 .${ext || 'unknown'} 格式` }, 400);
          }
          const node = await env.DB.prepare('SELECT node_id, name FROM nodes WHERE node_id = ?').bind(nodeId).first();
          if (!node) return json({ error: '下载节点不存在' }, 404);

          const srcStorage = await resolveStorage(b.storageId);
          const destStorage = await resolveStorage(b.destStorageId || srcStorage.id);
          const fileName = baseName(key);
          const defaultStem = fileName.replace(/\.(tar\.(gz|bz2|xz)|zip|rar|7z|tar|gz|tgz|bz2|xz)$/i, '') || 'extracted';
          const destPrefix = normalizeTargetPrefix(b.destPrefix ?? `${parentDir(key)}${defaultStem}`);
          const password = typeof b.password === 'string' ? b.password : '';

          const cmd = {
            type: 'extract',
            storageId: srcStorage.id,
            storageName: srcStorage.name,
            bucket: srcStorage.bucket,
            key,
            fileName,
            destStorageId: destStorage.id,
            destStorageName: destStorage.name,
            destBucket: destStorage.bucket,
            destPrefix,
            password,
          };
          await env.DB.prepare('INSERT INTO node_cmds (id, node_id, cmd_json, created_at) VALUES (?, ?, ?, ?)').bind(
            randomToken(8), nodeId, JSON.stringify(cmd), Date.now()
          ).run();
          return json({
            ok: true,
            nodeId,
            nodeName: node.name,
            destStorageName: destStorage.name,
            destPrefix,
          });
        }

        if (p === '/api/offline/task-action' && m === 'POST') {
          const b = await parseJson(req);
          const nodeId = String(b.nodeId || '').trim();
          const gid = String(b.gid || '').trim();
          const action = String(b.action || '').trim();
          if (!nodeId || !gid || !['pause', 'resume', 'remove'].includes(action)) {
            return json({ error: '参数无效' }, 400);
          }
          await env.DB.prepare('INSERT INTO node_cmds (id, node_id, cmd_json, created_at) VALUES (?, ?, ?, ?)').bind(
            randomToken(8), nodeId, JSON.stringify({ type: action, gid }), Date.now()
          ).run();
          return json({ ok: true });
        }

        if (p.startsWith('/api/offline/node/') && m === 'DELETE') {
          const nid = decodeURIComponent(p.slice('/api/offline/node/'.length));
          await env.DB.batch([
            env.DB.prepare('DELETE FROM nodes WHERE node_id = ?').bind(nid),
            env.DB.prepare('DELETE FROM node_cmds WHERE node_id = ?').bind(nid),
          ]);
          return json({ ok: true });
        }

        return json({ error: 'Not Found' }, 404);
      }

      // Static Assets (SPA fallback handled by Workers Assets)
      return env.ASSETS.fetch(req);
    } catch (err) {
      console.error('[Worker Error]', err);
      return json({ error: err?.message || '服务内部错误' }, 500);
    }
  },
};
