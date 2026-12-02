/**
 * admin-favicon-upload Edge Function
 *
 * Accepts a favicon file upload from an authenticated admin session,
 * stores it in the `site-assets` Supabase Storage bucket (public),
 * and returns the public URL.
 *
 * The admin session token (issued by admin-auth) is verified via HMAC
 * against the ADMIN_KEY secret.
 */

import { createHmac } from 'node:crypto';
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-admin-token',
};

const MAX_FILE_SIZE = 2 * 1024 * 1024; // 2 MB
// SVG is deliberately excluded: it can carry JavaScript and would execute on
// the public Supabase storage origin. Types are verified from magic bytes.
const ALLOWED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};
const BUCKET = 'site-assets';

function detectImageType(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  )
    return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  )
    return 'image/webp';
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00
  )
    return 'image/x-icon';
  return null;
}

function signToken(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const ab = encoder.encode(a.padEnd(256));
  const bb = encoder.encode(b.padEnd(256));
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function verifyAdminToken(token: string, secret: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  const expectedSig = signToken(encoded, secret);
  if (!constantTimeEqual(sig, expectedSig)) return false;

  try {
    const payload = JSON.parse(atob(encoded)) as { role?: string; exp?: number };
    if (payload.role !== 'admin') return false;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000))
      return false;
    return true;
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  // Normalize identically to admin-auth so HMAC tokens verify correctly even
  // if the stored secret picked up stray quotes/whitespace when it was set.
  const configuredKey = Deno.env
    .get('ADMIN_KEY')
    ?.trim()
    .replace(/^["']+|["']+$/g, '');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!configuredKey || !supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Server configuration incomplete' }), {
      status: 503,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const headerToken =
    req.headers.get('x-admin-token') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';

  if (!headerToken || !verifyAdminToken(headerToken.trim(), configuredKey)) {
    return new Response(JSON.stringify({ error: 'Unauthorized admin session' }), {
      status: 401,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  // Reject oversized bodies before buffering the multipart payload.
  const contentLength = Number(req.headers.get('content-length') || '0');
  if (contentLength > MAX_FILE_SIZE + 64 * 1024) {
    return new Response(
      JSON.stringify({ error: `File too large (max ${MAX_FILE_SIZE / 1024 / 1024} MB)` }),
      { status: 413, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  }

  // Parse multipart form data
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return new Response(JSON.stringify({ error: 'Expected multipart form data with a file' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const file = formData.get('file') as File | null;
  if (!file || !(file instanceof File)) {
    return new Response(JSON.stringify({ error: 'Missing "file" field' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  if (file.size > MAX_FILE_SIZE) {
    return new Response(
      JSON.stringify({ error: `File too large (max ${MAX_FILE_SIZE / 1024 / 1024} MB)` }),
      { status: 413, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  }

  const bytes = await file.arrayBuffer();

  // Trust the bytes, not the client-declared file.type or file name.
  const detectedType = detectImageType(new Uint8Array(bytes));
  if (!detectedType || !ALLOWED_TYPES.has(detectedType)) {
    return new Response(
      JSON.stringify({
        error: `Unsupported file type. Allowed: PNG, JPEG, WebP, ICO.`,
      }),
      { status: 415, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  }

  const storagePath = `favicon.${EXTENSIONS[detectedType] || 'png'}`;

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // Ensure bucket exists (public so favicon URL works without auth)
  const { error: bucketError } = await supabase.storage.createBucket(BUCKET, {
    public: true,
    fileSizeLimit: MAX_FILE_SIZE,
    allowedMimeTypes: [...ALLOWED_TYPES],
  });
  // Ignore "already exists" errors
  if (bucketError && !bucketError.message?.includes('already exists')) {
    console.error('Failed to create bucket:', bucketError);
  }

  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(storagePath, bytes, {
    contentType: detectedType,
    upsert: true,
    cacheControl: '3600',
  });

  if (uploadError) {
    console.error('Failed to upload favicon:', uploadError);
    return new Response(JSON.stringify({ error: 'Failed to upload favicon.' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(storagePath);

  return new Response(
    JSON.stringify({
      ok: true,
      url: urlData.publicUrl,
    }),
    {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    }
  );
});
