/* 示波器 3D 實驗室 — PWA 與 RWD 輔助
 * - 註冊 Service Worker、偵測新版本
 * - 「安裝」按鈕（beforeinstallprompt）與 iOS 加入主畫面說明
 * - 全螢幕切換、離線 / 上線提示、手機直向轉橫向提示
 */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const net = $('#net');
  let netTimer = 0;

  function notice(text, ms = 3500, action) {
    if (!net) return;
    clearTimeout(netTimer);
    net.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = text;
    net.appendChild(span);
    if (action) {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.onclick = action.run;
      net.appendChild(b);
    }
    net.classList.add('show');
    if (ms) netTimer = setTimeout(() => net.classList.remove('show'), ms);
  }

  /* ---------- Service Worker ---------- */
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', async () => {
      try {
        const reg = await navigator.serviceWorker.register('sw.js');
        const promptUpdate = worker => notice('🔄 有新版本可以使用', 0, {
          label: '立即更新', run: () => worker.postMessage('SKIP_WAITING')
        });
        if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (!w) return;
          w.addEventListener('statechange', () => {
            if (w.state !== 'installed') return;
            if (navigator.serviceWorker.controller) promptUpdate(w);
            else notice('✅ 已可離線使用', 3000);
          });
        });
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (reloaded) return;
          reloaded = true;
          location.reload();
        });
      } catch (e) {
        console.warn('Service Worker 註冊失敗：', e);
      }
    });
  }

  /* ---------- 安裝為 App ---------- */
  const bInstall = $('#bInstall');
  let deferred = null;
  const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferred = e;
    if (bInstall) bInstall.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    if (bInstall) bInstall.hidden = true;
    notice('🎉 已安裝到裝置，可從主畫面開啟', 4000);
  });
  if (isIOS && !standalone && bInstall) bInstall.hidden = false;
  if (bInstall) bInstall.addEventListener('click', async () => {
    if (deferred) {
      deferred.prompt();
      await deferred.userChoice;
      deferred = null;
      bInstall.hidden = true;
    } else if (isIOS) {
      notice('在 Safari 點「分享」→「加入主畫面」即可安裝', 6000);
    }
  });

  /* ---------- 全螢幕 ---------- */
  const bFull = $('#bFull');
  const root = document.documentElement;
  const reqFull = root.requestFullscreen || root.webkitRequestFullscreen;
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  if (bFull) {
    if (!reqFull || standalone) bFull.hidden = true;
    bFull.addEventListener('click', () => {
      if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else reqFull.call(root);
    });
    const sync = () => bFull.classList.toggle('on', !!fsElement());
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
  }

  /* ---------- 離線 / 上線 ---------- */
  window.addEventListener('offline', () => notice('📴 目前離線：已快取的內容仍可使用', 4000));
  window.addEventListener('online', () => notice('🌐 已恢復網路連線', 2500));

  /* ---------- 開始畫面關閉後：手機直向提示轉橫向 ---------- */
  const hint = $('#rotateHint');
  const onStarted = () => {
    document.body.classList.add('started');
    if (hint && matchMedia('(max-width:480px) and (orientation:portrait)').matches) {
      hint.classList.add('show');
      setTimeout(() => hint.classList.remove('show'), 5000);
    }
  };
  if (!document.getElementById('start')) onStarted();
  else new MutationObserver((_, obs) => {
    if (!document.getElementById('start')) { obs.disconnect(); onStarted(); }
  }).observe(document.body, { childList: true });

  const land = matchMedia('(orientation:landscape)');
  const onOrient = e => { if (e.matches && hint) hint.classList.remove('show'); };
  if (land.addEventListener) land.addEventListener('change', onOrient);
})();
