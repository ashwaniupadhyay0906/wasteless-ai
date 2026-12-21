// Upload a file to S3-compatible storage (AWS S3, Cloudflare R2, Backblaze B2, MinIO) with AWS Signature V4.
import crypto from 'node:crypto';

const h = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hm = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

export async function s3Put({ endpoint, region = 'auto', bucket, accessKey, secretKey }, key, body, contentType = 'application/octet-stream') {
  const url = new URL(`${endpoint.replace(/\/$/, '')}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`);
  const now = new Date(); const amz = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); const day = amz.slice(0, 8);
  const payloadHash = h(body);
  const headers = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amz, 'content-type': contentType };
  const signed = Object.keys(headers).sort();
  const canonical = ['PUT', url.pathname, '', ...signed.map((k) => `${k}:${headers[k]}`), '', signed.join(';'), payloadHash].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amz, scope, h(canonical)].join('\n');
  const kSig = hm(hm(hm(hm('AWS4' + secretKey, day), region), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', kSig).update(toSign).digest('hex');
  const res = await fetch(url, { method: 'PUT', body, headers: { ...headers, Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}` } });
  if (!res.ok) throw new Error(`Storage upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return url.toString();
}
