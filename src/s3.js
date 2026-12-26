// Lightweight S3-compatible client for Cloudflare Workers using aws4fetch
// Works with: Railway Buckets, Cloudflare R2, Oracle Cloud Object Storage, AWS S3, Backblaze B2, MinIO, etc.
import { AwsClient } from 'aws4fetch';

function cleanEndpoint(ep) {
  return String(ep || '').trim().replace(/\/+$/, '');
}

export function encodeS3Key(key) {
  return String(key || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()))
    .join('/');
}

function encodeContentDisposition(type, filename) {
  const fallback = String(filename || 'file').replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'file';
  const encoded = encodeURIComponent(String(filename || 'file'))
    .replace(/['()]/g, escape)
    .replace(/\*/g, '%2A');
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function makeAwsClient(storage) {
  return new AwsClient({
    accessKeyId: storage.accessKeyId,
    secretAccessKey: storage.secretAccessKey,
    service: 's3',
    region: storage.region || 'auto',
    retries: 2,
  });
}

export function buildObjectUrl(storage, key = '', queryParams = {}) {
  const ep = cleanEndpoint(storage.endpoint);
  const u = new URL(ep);
  const isPath = storage.urlStyle === 'path';
  const basePath = u.pathname.replace(/\/+$/, '');
  const encodedKey = key ? encodeS3Key(key) : '';

  if (isPath) {
    u.pathname = `${basePath}/${encodeURIComponent(storage.bucket)}${encodedKey ? '/' + encodedKey : ''}`;
  } else {
    u.hostname = `${storage.bucket}.${u.hostname}`;
    u.pathname = encodedKey ? `${basePath}/${encodedKey}` : `${basePath || '/'}`;
  }
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  }
  return u;
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? decodeXmlEntities(m[1]) : '';
}

export async function s3ListAllObjects(storage) {
  const aws = makeAwsClient(storage);
  const all = [];
  let token = '';
  let guard = 0;

  while (guard++ < 30) {
    const url = buildObjectUrl(storage, '', {
      'list-type': '2',
      'max-keys': '1000',
      ...(token ? { 'continuation-token': token } : {}),
    });
    const resp = await aws.fetch(url.toString(), { method: 'GET' });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`S3 列举失败 (${resp.status}): ${txt.slice(0, 200)}`);
    }
    const xml = await resp.text();
    const matches = xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g);
    for (const m of matches) {
      const block = m[1];
      const key = extractTag(block, 'Key');
      if (!key) continue;
      all.push({
        key,
        size: Number(extractTag(block, 'Size') || 0),
        lastModified: extractTag(block, 'LastModified') || new Date().toISOString(),
        etag: extractTag(block, 'ETag').replace(/"/g, ''),
      });
    }
    const truncated = extractTag(xml, 'IsTruncated') === 'true';
    const nextToken = extractTag(xml, 'NextContinuationToken');
    if (truncated && nextToken) {
      token = nextToken;
    } else {
      break;
    }
  }
  return all;
}

export async function s3HeadObject(storage, key) {
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, key);
  const resp = await aws.fetch(url.toString(), { method: 'HEAD' });
  if (!resp.ok) {
    throw new Error(`对象不存在或无法访问 (${resp.status})`);
  }
  return {
    size: Number(resp.headers.get('content-length') || 0),
    contentType: resp.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function s3PutObject(storage, key, body, contentType = 'application/octet-stream') {
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, key);
  const resp = await aws.fetch(url.toString(), {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body,
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`S3 写入失败 (${resp.status}): ${txt.slice(0, 200)}`);
  }
  return true;
}

export async function s3GetObjectText(storage, key, maxBytes = 1024 * 1024) {
  const head = await s3HeadObject(storage, key);
  if (head.size > maxBytes) {
    throw new Error('文本文件超过 1 MB，请直接下载查看');
  }
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, key);
  const resp = await aws.fetch(url.toString(), { method: 'GET' });
  if (!resp.ok) throw new Error(`读取文件失败 (${resp.status})`);
  return { content: await resp.text(), size: head.size };
}

export async function s3CopyObject(storage, sourceKey, destKey) {
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, destKey);
  const copySource = `/${encodeURIComponent(storage.bucket)}/${encodeS3Key(sourceKey)}`;
  const resp = await aws.fetch(url.toString(), {
    method: 'PUT',
    headers: { 'x-amz-copy-source': copySource },
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`S3 复制失败 (${resp.status}): ${txt.slice(0, 200)}`);
  }
  return true;
}

export async function s3DeleteObject(storage, key) {
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, key);
  const resp = await aws.fetch(url.toString(), { method: 'DELETE' });
  if (!resp.ok && resp.status !== 204 && resp.status !== 404) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`S3 删除失败 (${resp.status}): ${txt.slice(0, 200)}`);
  }
  return true;
}

export async function s3DeleteKeys(storage, keys) {
  // Use batched parallel DELETE (more broadly compatible across Oracle/R2/Tigris/MinIO than DeleteObjects XML MD5 quirks)
  const chunkSize = 12;
  for (let i = 0; i < keys.length; i += chunkSize) {
    await Promise.all(keys.slice(i, i + chunkSize).map((k) => s3DeleteObject(storage, k)));
  }
}

export async function s3PresignPut(storage, key, contentType, expiresIn = 3600) {
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, key, { 'X-Amz-Expires': String(expiresIn) });
  const req = new Request(url.toString(), {
    method: 'PUT',
    headers: { 'Content-Type': contentType || 'application/octet-stream' },
  });
  const signed = await aws.sign(req, { aws: { signQuery: true } });
  return signed.url;
}

export async function s3PresignGet(storage, key, { download = false, filename = '', contentType = '', expiresIn = 3600 } = {}) {
  const aws = makeAwsClient(storage);
  const name = filename || key.split('/').pop() || 'file';
  const url = buildObjectUrl(storage, key, {
    'X-Amz-Expires': String(expiresIn),
    'response-content-disposition': encodeContentDisposition(download ? 'attachment' : 'inline', name),
    ...(contentType ? { 'response-content-type': contentType } : {}),
  });
  const req = new Request(url.toString(), { method: 'GET' });
  const signed = await aws.sign(req, { aws: { signQuery: true } });
  return signed.url;
}

export async function s3TryConfigureCors(storage, origins = ['*']) {
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, '', { cors: '' });
  const rules = origins.map((o) => `<AllowedOrigin>${o}</AllowedOrigin>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<CORSConfiguration>
  <CORSRule>
    ${rules}
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedMethod>POST</AllowedMethod>
    <AllowedMethod>DELETE</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader>
    <ExposeHeader>Content-Length</ExposeHeader>
    <ExposeHeader>Content-Type</ExposeHeader>
    <ExposeHeader>Content-Range</ExposeHeader>
    <ExposeHeader>Accept-Ranges</ExposeHeader>
    <MaxAgeSeconds>86400</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>`;
  try {
    const resp = await aws.fetch(url.toString(), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/xml' },
      body: xml,
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function s3TestConnection(storage) {
  const aws = makeAwsClient(storage);
  const url = buildObjectUrl(storage, '', { 'list-type': '2', 'max-keys': '1' });
  const resp = await aws.fetch(url.toString(), { method: 'GET' });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${txt.slice(0, 220)}`);
  }
  return true;
}
