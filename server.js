// Performia development server with a real upload and YouTube publishing flow.
// Start with: YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... YOUTUBE_REFRESH_TOKEN=... node server.js
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const port = process.env.PORT || 3000;
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

const key = process.env.YOUTUBE_API_KEY;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const uploadDir = path.join(root, 'uploads', 'tmp');
const dataDir = path.join(root, 'data');
const uploadsDbPath = path.join(dataDir, 'uploads.json');
const MAX_UPLOAD_SIZE = Number(process.env.MAX_UPLOAD_SIZE || 200 * 1024 * 1024);
const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv']);
const ALLOWED_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska']);
const shortsCache = new Map(); // query -> { videos, expires } — cuts YouTube quota use on repeat explore-feed loads
const SHORTS_CACHE_TTL_MS = 10 * 60 * 1000;

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

const videoAvailabilityCache = new Map(); // youtubeVideoId -> { available, expires }
const VIDEO_AVAILABILITY_TTL_MS = 30 * 60 * 1000;

// Drops records whose YouTube video was deleted/made private outside the app,
// so a removed video doesn't keep showing in the feed. videos.list costs only
// 1 quota unit total per batch (vs. 100 for a search), and results are cached.
async function filterAvailableUploads(records) {
  if (!key) return records;
  const now = Date.now();
  const idsToCheck = [...new Set(records.map(r => r.youtubeVideoId).filter(Boolean))]
    .filter(id => {
      const cached = videoAvailabilityCache.get(id);
      return !cached || cached.expires <= now;
    });

  if (idsToCheck.length) {
    try {
      const params = new URLSearchParams({ part: 'id', id: idsToCheck.slice(0, 50).join(','), key });
      const response = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params}`);
      const data = await response.json();
      const foundIds = new Set((data.items || []).map(item => item.id));
      for (const id of idsToCheck) {
        videoAvailabilityCache.set(id, { available: foundIds.has(id), expires: now + VIDEO_AVAILABILITY_TTL_MS });
      }
    } catch {
      // Network hiccup: don't hide real content over a transient failure. Retry sooner.
      for (const id of idsToCheck) {
        if (!videoAvailabilityCache.has(id)) videoAvailabilityCache.set(id, { available: true, expires: now + 60000 });
      }
    }
  }

  return records.filter(r => (videoAvailabilityCache.get(r.youtubeVideoId) || { available: true }).available);
}

function loadUploads() {
  if (!fs.existsSync(uploadsDbPath)) return [];
  try {
    return JSON.parse(fs.readFileSync(uploadsDbPath, 'utf8'));
  } catch {
    return [];
  }
}

function saveUploads(records) {
  ensureDir(dataDir);
  fs.writeFileSync(uploadsDbPath, JSON.stringify(records, null, 2));
}

function getMimeType(filePath, fallback = 'application/octet-stream') {
  const ext = path.extname(filePath).toLowerCase();
  const map = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska' };
  return map[ext] || fallback;
}

function parseMultipart(req, headers) {
  return new Promise((resolve, reject) => {
    const contentType = headers['content-type'] || '';
    const boundaryMatch = contentType.match(/boundary=(.+)$/i);
    if (!boundaryMatch) return reject(new Error('Missing multipart boundary'));

    const boundary = `--${boundaryMatch[1]}`;
    const boundaryBuffer = Buffer.from(boundary, 'utf8');
    const chunks = [];
    let size = 0;

    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_UPLOAD_SIZE + 1024 * 1024) {
        reject(new Error(`Upload exceeds the ${Math.round(MAX_UPLOAD_SIZE / (1024 * 1024))}MB limit.`));
        req.destroy();
        return;
      }
      chunks.push(Buffer.from(chunk));
    });

    req.on('end', () => {
      const buffer = Buffer.concat(chunks);
      const fields = {};
      const files = {};
      let searchStart = 0;

      while (true) {
        const boundaryIndex = buffer.indexOf(boundaryBuffer, searchStart);
        if (boundaryIndex === -1) break;

        const nextBoundary = buffer.indexOf(boundaryBuffer, boundaryIndex + boundaryBuffer.length);
        if (nextBoundary === -1) break;

        let partBuffer = buffer.slice(boundaryIndex + boundaryBuffer.length, nextBoundary);
        if (partBuffer.length >= 2 && partBuffer[0] === 13 && partBuffer[1] === 10) partBuffer = partBuffer.subarray(2);
        if (partBuffer.length >= 1 && partBuffer[0] === 10) partBuffer = partBuffer.subarray(1);

        const headerSeparator = partBuffer.indexOf(Buffer.from('\r\n\r\n'));
        if (headerSeparator === -1) {
          searchStart = nextBoundary;
          continue;
        }

        const headersText = partBuffer.slice(0, headerSeparator).toString('utf8');
        const bodyBuffer = partBuffer.slice(headerSeparator + 4);
        const trimmedBody = bodyBuffer.length >= 2 && bodyBuffer[bodyBuffer.length - 2] === 13 && bodyBuffer[bodyBuffer.length - 1] === 10
          ? bodyBuffer.subarray(0, -2)
          : bodyBuffer;

        const nameMatch = headersText.match(/name="([^"]+)"/i);
        const filenameMatch = headersText.match(/filename="([^"]*)"/i);
        const name = nameMatch ? nameMatch[1] : '';

        if (name) {
          if (filenameMatch && filenameMatch[1]) {
            files[name] = {
              filename: filenameMatch[1],
              buffer: trimmedBody,
              mimeType: headersText.match(/Content-Type:\s*([^\r\n]+)/i)?.[1] || 'application/octet-stream'
            };
          } else {
            fields[name] = trimmedBody.toString('utf8');
          }
        }

        searchStart = nextBoundary;
      }

      resolve({ fields, files });
    });

    req.on('error', reject);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', chunk => data += chunk);
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function requestJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    const transport = url.startsWith('https') ? https : http;
    const req = transport.request(url, {
      method: options.method || 'GET',
      headers: options.headers || {}
    }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: options.parseJson === false ? data : (data ? JSON.parse(data) : null)
          });
        } catch (error) {
          resolve({ statusCode: res.statusCode || 0, headers: res.headers, body: data });
        }
      });
    });

    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function streamUpload(url, options = {}) {
  return new Promise((resolve, reject) => {
    const transport = url.startsWith('https') ? https : http;
    const req = transport.request(url, {
      method: options.method || 'PUT',
      headers: options.headers || {}
    }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ statusCode: res.statusCode || 0, headers: res.headers, body: data }));
    });

    req.on('error', reject);
    options.stream.on('error', reject);
    options.stream.pipe(req);
  });
}

async function getYoutubeAccessToken() {
  if (process.env.YOUTUBE_ACCESS_TOKEN) return process.env.YOUTUBE_ACCESS_TOKEN;

  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const refreshToken = process.env.YOUTUBE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Missing YouTube OAuth credentials. Set YOUTUBE_ACCESS_TOKEN or YOUTUBE_CLIENT_ID/YOUTUBE_CLIENT_SECRET/YOUTUBE_REFRESH_TOKEN.');
  }

  const tokenResponse = await requestJson('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    }).toString(),
    parseJson: true
  });

  if (tokenResponse.statusCode !== 200 || !tokenResponse.body?.access_token) {
    const detail = tokenResponse.body?.error_description || tokenResponse.body?.error || 'Unknown token error';
    throw new Error(`Could not refresh YouTube OAuth token: ${detail}`);
  }

  return tokenResponse.body.access_token;
}

async function uploadToYouTube(filePath, details) {
  const title = (details.title || 'Performia upload').trim().slice(0, 100);
  const description = (details.description || '').trim().slice(0, 5000);
  const tags = (details.tags || []).filter(Boolean).slice(0, 20);
  const privacyStatus = details.privacyStatus || process.env.YOUTUBE_PRIVACY_STATUS || 'private';
  const mimeType = getMimeType(filePath);
  const stats = fs.statSync(filePath);

  const token = await getYoutubeAccessToken();
  const metadata = {
    snippet: {
      title,
      description,
      tags,
      categoryId: '10'
    },
    status: { privacyStatus }
  };

  const initResponse = await requestJson('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(stats.size)
    },
    body: JSON.stringify(metadata),
    parseJson: false
  });

  if (initResponse.statusCode < 200 || initResponse.statusCode >= 300) {
    throw new Error(`YouTube initialization failed (${initResponse.statusCode}): ${initResponse.body || 'No detail provided.'}`);
  }

  const location = initResponse.headers.location;
  if (!location) {
    throw new Error('YouTube did not return a resumable upload location.');
  }

  const uploadResponse = await streamUpload(location, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': mimeType,
      'Content-Length': String(stats.size)
    },
    stream: fs.createReadStream(filePath)
  });

  if (uploadResponse.statusCode < 200 || uploadResponse.statusCode >= 300) {
    throw new Error(`YouTube upload failed (${uploadResponse.statusCode}): ${uploadResponse.body || 'No detail provided.'}`);
  }

  let parsedResponse = null;
  try { parsedResponse = JSON.parse(uploadResponse.body); } catch {}
  if (!parsedResponse?.id) {
    throw new Error('YouTube did not return a video ID.');
  }

  return { videoId: parsedResponse.id };
}

// One-time setup flow: visit /api/auth/google, approve, and the callback prints a
// refresh token to paste into .env as YOUTUBE_REFRESH_TOKEN.
function oauthRedirectUri() {
  return process.env.YOUTUBE_REDIRECT_URI || `http://localhost:${port}/api/auth/callback/google`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/auth/google') {
    if (!process.env.YOUTUBE_CLIENT_ID) return send(res, 500, 'Missing YOUTUBE_CLIENT_ID in .env', 'text/plain');
    const params = new URLSearchParams({
      client_id: process.env.YOUTUBE_CLIENT_ID,
      redirect_uri: oauthRedirectUri(),
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/youtube.upload',
      access_type: 'offline',
      prompt: 'consent'
    });
    res.writeHead(302, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
    return res.end();
  }

  if (url.pathname === '/api/auth/callback/google') {
    const code = url.searchParams.get('code');
    if (!code) return send(res, 400, `Authorization failed: ${url.searchParams.get('error') || 'no code returned'}`, 'text/plain');
    try {
      const tokenResponse = await requestJson('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: process.env.YOUTUBE_CLIENT_ID,
          client_secret: process.env.YOUTUBE_CLIENT_SECRET,
          redirect_uri: oauthRedirectUri(),
          grant_type: 'authorization_code'
        }).toString(),
        parseJson: true
      });
      const refresh = tokenResponse.body?.refresh_token;
      if (!refresh) {
        const detail = tokenResponse.body?.error_description || tokenResponse.body?.error || 'No refresh_token returned.';
        return send(res, 400, `Could not get a refresh token: ${detail}`, 'text/plain');
      }
      return send(res, 200, `Success. Add this line to .env, then restart the server:\n\nYOUTUBE_REFRESH_TOKEN=${refresh}\n`, 'text/plain');
    } catch (error) {
      return send(res, 500, `Token exchange failed: ${error.message}`, 'text/plain');
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/upload') {
    try {
      const { fields, files } = await parseMultipart(req, req.headers);
      const videoFile = files.videoFile || files.file;
      const title = String(fields.title || '').trim();
      const caption = String(fields.caption || '').trim();
      const genre = String(fields.genre || '').trim();
      const danceStyle = String(fields.danceStyle || '').trim();
      const songName = String(fields.songName || '').trim();
      const visibility = String(fields.visibility || 'Public').trim();
      const tags = String(fields.tags || '').split(/\s+/).filter(Boolean).slice(0, 10);
      const uploader = String(fields.uploader || 'anonymous').trim() || 'anonymous';

      if (!videoFile?.buffer?.length) return send(res, 400, { success: false, error: 'Please choose a video file.' });
      if (!title) return send(res, 400, { success: false, error: 'Please add a title.' });
      if (videoFile.buffer.length > MAX_UPLOAD_SIZE) return send(res, 400, { success: false, error: `Video must be ${Math.round(MAX_UPLOAD_SIZE / (1024 * 1024))}MB or smaller.` });

      const ext = path.extname(videoFile.filename || '').toLowerCase();
      const mimeType = (videoFile.mimeType || '').toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIME_TYPES.has(mimeType)) {
        return send(res, 400, { success: false, error: 'Only MP4, MOV, WebM, or MKV video files are supported.' });
      }

      ensureDir(uploadDir);
      const tempPath = path.join(uploadDir, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext || '.mp4'}`);
      fs.writeFileSync(tempPath, videoFile.buffer);

      const records = loadUploads();
      const record = {
        id: `upload-${Date.now()}`,
        uploader,
        title,
        caption,
        genre,
        danceStyle,
        songName,
        visibility,
        status: 'processing',
        youtubeVideoId: null,
        createdAt: new Date().toISOString(),
        fileName: videoFile.filename || 'video',
        fileSize: videoFile.buffer.length
      };
      records.unshift(record);
      saveUploads(records);

      try {
        const youtubeResult = await uploadToYouTube(tempPath, {
          title,
          description: `${caption}${caption && genre ? '\n' : ''}${genre}${danceStyle ? `\nStyle: ${danceStyle}` : ''}${songName ? `\nSong: ${songName}` : ''}`.trim(),
          tags,
          privacyStatus: visibility === 'Public' ? 'public' : visibility === 'Followers only' ? 'unlisted' : 'private'
        });

        record.status = 'published';
        record.youtubeVideoId = youtubeResult.videoId;
        record.updatedAt = new Date().toISOString();
        saveUploads(records);

        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
        return send(res, 200, { success: true, message: 'Your performance was uploaded successfully.', record });
      } catch (error) {
        record.status = 'failed';
        record.error = error.message;
        record.updatedAt = new Date().toISOString();
        saveUploads(records);
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
        return send(res, 500, { success: false, error: error.message });
      }
    } catch (error) {
      return send(res, 400, { success: false, error: error.message || 'Upload failed.' });
    }
  }

  // --- Supabase auth (REST, no SDK) ---
  if (req.method === 'POST' && (url.pathname === '/api/auth/register' || url.pathname === '/api/auth/login')) {
    const supabaseUrl = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) {
      return send(res, 500, { success: false, error: 'Missing SUPABASE_URL or SUPABASE_ANON_KEY. Add them to .env and restart.' });
    }

    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { success: false, error: 'Invalid request body.' });
    }

    const email = String(payload.email || '').trim();
    const password = String(payload.password || '');
    if (!email || !password) return send(res, 400, { success: false, error: 'Email and password are required.' });

    const isRegister = url.pathname === '/api/auth/register';
    const endpoint = isRegister
      ? `${supabaseUrl}/auth/v1/signup`
      : `${supabaseUrl}/auth/v1/token?grant_type=password`;

    // Extra profile fields ride along as user metadata on signup.
    const body = isRegister
      ? {
          email,
          password,
          data: {
            name: String(payload.name || '').trim(),
            username: String(payload.username || '').trim(),
            role: String(payload.role || '').trim(),
            country: String(payload.country || '').trim(),
            language: String(payload.language || '').trim(),
            genre: String(payload.genre || '').trim(),
            danceStyle: String(payload.danceStyle || '').trim()
          }
        }
      : { email, password };

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { apikey: anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await response.json();

      if (!response.ok) {
        const detail = data.msg || data.error_description || data.message || data.error || 'Authentication failed.';
        return send(res, response.status, { success: false, error: detail });
      }

      // Signup with email confirmation on returns a user but no session.
      if (isRegister && !data.access_token) {
        return send(res, 200, { success: true, needsConfirmation: true, message: 'Check your email to confirm your account, then log in.' });
      }

      const user = data.user || data;
      return send(res, 200, {
        success: true,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        user: {
          id: user.id,
          email: user.email,
          name: user.user_metadata?.name || '',
          username: user.user_metadata?.username || ''
        }
      });
    } catch (error) {
      return send(res, 502, { success: false, error: `Could not reach Supabase: ${error.message}` });
    }
  }

  if (url.pathname === '/api/auth/me') {
    const supabaseUrl = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!supabaseUrl || !anonKey) return send(res, 500, { success: false, error: 'Supabase is not configured.' });
    if (!token) return send(res, 401, { success: false, error: 'Not signed in.' });

    try {
      const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (!response.ok) return send(res, 401, { success: false, error: 'Session expired. Please log in again.' });
      const meta = data.user_metadata || {};
      return send(res, 200, {
        success: true,
        user: {
          id: data.id,
          email: data.email,
          name: meta.name || '',
          username: meta.username || '',
          role: meta.role || '',
          country: meta.country || '',
          language: meta.language || '',
          genre: meta.genre || '',
          danceStyle: meta.danceStyle || ''
        }
      });
    } catch (error) {
      return send(res, 502, { success: false, error: `Could not reach Supabase: ${error.message}` });
    }
  }

  // Self-service password change: the caller's own access token is proof enough
  // of identity, matching Supabase's own updateUser() flow (no old password needed).
  if (req.method === 'POST' && url.pathname === '/api/auth/change-password') {
    const supabaseUrl = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!supabaseUrl || !anonKey) return send(res, 500, { success: false, error: 'Supabase is not configured.' });
    if (!token) return send(res, 401, { success: false, error: 'Not signed in.' });

    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { success: false, error: 'Invalid request body.' });
    }

    const password = String(payload.password || '');
    if (password.length < 6) return send(res, 400, { success: false, error: 'Password must be at least 6 characters.' });

    try {
      const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
        method: 'PUT',
        headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      const data = await response.json();
      if (!response.ok) {
        const detail = data.msg || data.error_description || data.message || 'Could not update password.';
        return send(res, response.status, { success: false, error: detail });
      }
      return send(res, 200, { success: true, message: 'Password updated.' });
    } catch (error) {
      return send(res, 502, { success: false, error: `Could not reach Supabase: ${error.message}` });
    }
  }

  // Serves uploaded-and-published records for the Home feed and Profile page.
  // No ?uploader= : public feed (published + visibility Public only).
  // With ?uploader=: that uploader's own published content, any visibility.
  if (req.method === 'GET' && url.pathname === '/api/uploads') {
    const uploader = url.searchParams.get('uploader');
    const records = loadUploads().filter(r => r.status === 'published');
    const filtered = uploader
      ? records.filter(r => r.uploader === uploader)
      : records.filter(r => r.visibility === 'Public');
    const available = await filterAvailableUploads(filtered);
    return send(res, 200, { success: true, uploads: available });
  }

  // "Trending" ranks real genres by how many Public uploads use them right
  // now — no fabricated numbers. Reflects actual site activity, not a daily
  // schedule; there's no external "trending hashtags" data source to pull from.
  if (req.method === 'GET' && url.pathname === '/api/trending') {
    const records = loadUploads().filter(r => r.status === 'published' && r.visibility === 'Public');
    const counts = new Map();
    for (const r of records) {
      const tag = (r.genre || '').trim();
      if (!tag) continue;
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    const trending = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([tag, count]) => ({ tag, count }));
    return send(res, 200, { success: true, trending });
  }

  if (url.pathname === '/api/youtube-shorts') {
    if (!key) return send(res, 500, { error: 'Missing YOUTUBE_API_KEY. Add it as an environment variable before starting the server.' });
    const query = (url.searchParams.get('query') || 'dance performance').slice(0, 100);
    const cacheKey = query.toLowerCase();
    const cached = shortsCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      return send(res, 200, { videos: cached.videos });
    }

    const params = new URLSearchParams({
      part: 'snippet', type: 'video', maxResults: '12', q: `${query} shorts`, videoDuration: 'short',
      videoEmbeddable: 'true', safeSearch: 'moderate', key
    });
    try {
      const api = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
      const data = await api.json();
      if (!api.ok) return send(res, api.status, { error: data.error?.message || 'YouTube request failed.' });
      const videos = data.items.map(item => ({
        id: item.id.videoId, title: item.snippet.title, channel: item.snippet.channelTitle,
        thumbnail: item.snippet.thumbnails.high?.url || item.snippet.thumbnails.medium?.url,
        publishedAt: item.snippet.publishedAt
      })).filter(video => video.id);
      shortsCache.set(cacheKey, { videos, expires: Date.now() + SHORTS_CACHE_TTL_MS });
      return send(res, 200, { videos });
    } catch {
      return send(res, 502, { error: 'Could not reach YouTube. Check your network and API key restrictions.' });
    }
  }

  const serveFile = f => {
    fs.readFile(f, (readErr, data) => {
      if (readErr) return send(res, 500, 'Server error', 'text/plain');
      send(res, 200, data.toString(), mime[path.extname(f)] || 'application/octet-stream');
    });
  };

  let file = path.normalize(path.join(root, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(root)) return send(res, 403, 'Forbidden', 'text/plain');

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      // Clean-URL support: /home resolves to home.html when there's no file extension.
      if (path.extname(file)) return send(res, 404, 'Not found', 'text/plain');
      const htmlFile = `${file}.html`;
      return fs.stat(htmlFile, (err2, stat2) => {
        if (err2 || !stat2.isFile()) return send(res, 404, 'Not found', 'text/plain');
        serveFile(htmlFile);
      });
    }
    serveFile(file);
  });
});

ensureDir(uploadDir);
server.listen(port, () => console.log(`Performia is running at http://localhost:${port}`));
