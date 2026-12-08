/* 示波器 3D 實驗室 — Service Worker
 * 1. 安裝時預先快取網站本體（App Shell）與 CDN 函式庫
 * 2. 網站本體：網路優先（拿得到新版就更新），離線時改用快取
 * 3. CDN 函式庫與字型：快取優先（版本已固定，不會變動）
 * 更新程式後請修改 VERSION，使用者重新整理時會出現「有新版本」提示。
 */
const VERSION = 'v1.0.0';
const SHELL = `osc3d-shell-${VERSION}`;
const RUNTIME = `osc3d-runtime-${VERSION}`;

const SHELL_FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/main.js',
  './js/pwa.js',
  './manifest.webmanifest',
  './assets/favicon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png'
];

const CDN_FILES = [
  'https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js',
  'https://cdn.jsdelivr.net/npm/tone@14.8.49/build/Tone.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/geometries/RoundedBoxGeometry.js'
];

const CDN_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(SHELL_FILES);
    // CDN 檔案個別快取，單一失敗不影響安裝
    const rt = await caches.open(RUNTIME);
    await Promise.all(CDN_FILES.map(u => rt.add(new Request(u, { mode: 'cors' })).catch(() => {})));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = [SHELL, RUNTIME];
    for (const key of await caches.keys()) if (!keep.includes(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

// 頁面按下「立即更新」時，讓新版 Service Worker 立刻接手
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // CDN 與字型：快取優先
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(req));
    return;
  }
  // 同網域：網路優先，離線時用快取
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req));
  }
});

async function cacheFirst(req) {
  const cached = await caches.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') (await caches.open(RUNTIME)).put(req, res.clone());
    return res;
  } catch (e) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function networkFirst(req) {
  try {
    // no-cache：向伺服器確認是否有新版，避免拿到瀏覽器 HTTP 快取的舊檔
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) (await caches.open(SHELL)).put(req, res.clone());
    return res;
  } catch (e) {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (req.mode === 'navigate') return caches.match('./index.html');
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}
