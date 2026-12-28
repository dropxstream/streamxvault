
window.initNetflixPlayer = function(videoSrc, thumbUrl, videoMeta) {
  const container = document.getElementById('video-container');
  const video = document.getElementById('video-player');
  const playPauseBtn = document.getElementById('play-pause-btn');
  const bigPlayBtn = document.getElementById('big-play-btn');
  const playIcon = document.getElementById('play-icon');
  const pauseIcon = document.getElementById('pause-icon');
  const progressContainer = document.getElementById('progress-container');
  const progressFilled = document.getElementById('progress-filled');
  const currentTimeDisplay = document.getElementById('current-time');
  const durationDisplay = document.getElementById('duration');
  const muteBtn = document.getElementById('mute-btn');
  const volumeIcon = document.getElementById('volume-icon');
  const muteIcon = document.getElementById('mute-icon');
  const volumeSlider = document.getElementById('volume-slider');
  const fullscreenBtn = document.getElementById('fullscreen-btn');
  const fullscreenIcon = document.getElementById('fullscreen-icon');
  const exitFullscreenIcon = document.getElementById('exit-fullscreen-icon');
  const rewindBtn = document.getElementById('rewind-btn');
  const forwardBtn = document.getElementById('forward-btn');
  const speedBtn = document.getElementById('speed-btn');
  let previewEl = document.getElementById('preview-canvas');
  const hiddenVideo = document.getElementById('preview-hidden-video');
  const previewTooltip = document.getElementById('preview-tooltip');
  const previewTimeDisplay = document.getElementById('preview-time');
  const qualityIndicator = document.getElementById('quality-btn') || document.getElementById('quality-indicator');
  const qualityMenu = document.getElementById('quality-menu');
  const qualityWrap = document.getElementById('quality-menu-wrap');
  const poster = thumbUrl || (video && video.getAttribute('poster')) || '';
  const QUALITY_PREF_KEY = 'sxv_preferred_quality';
  let activeHls = null;
  let prefetchCtrl = null;
  let waitStallTimer = null;

  // Background pre-fetch of VAST pre-roll ad (reuses early prefetch if already started in watch.html)
  let prerollAdPromise = window.__sxvPrerollPromise || null;
  if (!prerollAdPromise) {
    try {
      prerollAdPromise = fetch('/api/vast/preroll', { cache: 'no-store' })
        .then(res => res.ok ? res.json() : { hasAd: false })
        .catch(() => ({ hasAd: false }));
    } catch (err) {
      prerollAdPromise = Promise.resolve({ hasAd: false });
    }
  }
  let prerollHandled = false;
  let isPrerollActive = false;

  if (hiddenVideo) hiddenVideo.remove();

  if (previewEl && previewEl.tagName === 'CANVAS') {
    const img = document.createElement('img');
    img.id = 'preview-canvas';
    img.className = 'preview-image';
    img.alt = '';
    previewEl.replaceWith(img);
    previewEl = img;
  }
  if (previewEl && poster) {
    if (previewEl.tagName === 'IMG') previewEl.src = poster;
    previewEl.style.backgroundImage = 'url("' + String(poster).replace(/"/g, '') + '")';
  }

  function getPreferredQuality() {
    try {
      return localStorage.getItem(QUALITY_PREF_KEY) || 'auto';
    } catch (e) {
      return 'auto';
    }
  }

  function savePreferredQuality(val) {
    try {
      localStorage.setItem(QUALITY_PREF_KEY, String(val || 'auto'));
    } catch (e) {}
  }

  function setQualityLabel(label, isAuto) {
    if (!qualityIndicator) return;
    const text = label || 'Auto';
    if (isAuto === false || text === 'Auto' || text.startsWith('Auto')) {
      qualityIndicator.textContent = text;
    } else {
      qualityIndicator.textContent = 'Auto · ' + text;
    }
  }

  function getLevelHeight(level) {
    if (!level) return 0;
    return level.height || (level.attrs && parseInt(String(level.attrs.RESOLUTION || '').split('x')[1], 10)) || 0;
  }

  function levelLabel(level) {
    if (!level) return 'Auto';
    const height = getLevelHeight(level);
    if (height >= 2160) return '4K';
    if (height) return height + 'p';
    if (level.bitrate) return Math.round(level.bitrate / 1000) + ' kbps';
    return 'Auto';
  }

  function formatBitrateBadge(bitrate) {
    if (!bitrate) return '';
    if (bitrate >= 1000000) return (bitrate / 1000000).toFixed(1).replace(/\.0$/, '') + ' Mbps';
    return Math.round(bitrate / 1000) + ' kbps';
  }

  function closeQualityMenu() {
    if (qualityMenu) qualityMenu.classList.add('hidden');
    if (qualityIndicator) qualityIndicator.setAttribute('aria-expanded', 'false');
  }

  function renderQualityMenu(options, activeValue, onSelect) {
    if (!qualityMenu) return;
    qualityMenu.innerHTML = '';
    options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quality-option' + (String(opt.value) === String(activeValue) ? ' active' : '');
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(opt.value) === String(activeValue) ? 'true' : 'false');
      const mainSpan = document.createElement('span');
      mainSpan.textContent = opt.label;
      btn.appendChild(mainSpan);
      if (opt.sub) {
        const subSpan = document.createElement('span');
        subSpan.className = 'quality-option-sub';
        subSpan.textContent = opt.sub;
        btn.appendChild(subSpan);
      }
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeQualityMenu();
        onSelect(opt);
      });
      qualityMenu.appendChild(btn);
    });
  }

  if (qualityIndicator && qualityMenu) {
    qualityIndicator.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = qualityMenu.classList.contains('hidden');
      qualityMenu.classList.toggle('hidden', !willOpen);
      qualityIndicator.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    if (qualityWrap) {
      qualityWrap.addEventListener('click', (e) => e.stopPropagation());
    }
    document.addEventListener('click', closeQualityMenu);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeQualityMenu();
    });
  }

  function showError(msg) {
    console.error('Video Error:', msg);
    const errDiv = document.createElement('div');
    errDiv.style.cssText = "position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#fff;background:rgba(220,38,38,0.9);padding:1rem 1.5rem;border-radius:8px;z-index:9999;font-weight:600;text-align:center;max-width:80%;";
    errDiv.textContent = '⚠️ ' + msg;
    container.appendChild(errDiv);
  }

  function debugLog(msg) {
    console.log('[StreamX Player]', msg);
  }

  video.addEventListener('error', (e) => {
    container.classList.remove('loading');
    let msg = "Unknown error";
    if (video.error) {
      switch (video.error.code) {
        case 1: msg = "Aborted"; break;
        case 2: msg = "Network error"; break;
        case 3: msg = "Decode error"; break;
        case 4: msg = "Source not supported"; break;
      }
      if (video.error.message) msg += ": " + video.error.message;
    }
    showError(msg);
  });

  debugLog('Source: ' + videoSrc);
  debugLog('HLS supported: ' + (typeof Hls !== 'undefined' && Hls.isSupported()));

  function createPrefetchController(videoEl, logFn) {
    const MAX_CACHE_BYTES = 36 * 1024 * 1024;
    const MAX_PREFETCH_CONCURRENCY = (navigator.connection && navigator.connection.saveData) ? 1 : 2;
    const cache = new Map();
    const inflight = new Map();
    const queued = [];
    const queuedUrls = new Set();
    const failedUrls = new Set();
    const levelFragments = new Map();
    let cachedBytes = 0;
    let activeCount = 0;
    let destroyed = false;

    function getBufferedAhead() {
      try {
        if (!videoEl || !videoEl.buffered) return 0;
        const t = videoEl.currentTime || 0;
        for (let i = 0; i < videoEl.buffered.length; i++) {
          if (t >= videoEl.buffered.start(i) - 0.15 && t <= videoEl.buffered.end(i)) {
            return Math.max(0, videoEl.buffered.end(i) - t);
          }
        }
      } catch (e) {}
      return 0;
    }

    function takeFromCache(url) {
      const entry = cache.get(url);
      if (!entry) return null;
      cache.delete(url);
      cachedBytes = Math.max(0, cachedBytes - entry.bytes);
      return entry;
    }

    function storeInCache(url, entry) {
      if (destroyed || !entry || !entry.bytes) return;
      if (entry.bytes > MAX_CACHE_BYTES * 0.6) return;
      if (cache.has(url)) {
        cachedBytes = Math.max(0, cachedBytes - cache.get(url).bytes);
        cache.delete(url);
      }
      while (cachedBytes + entry.bytes > MAX_CACHE_BYTES && cache.size > 0) {
        const oldestKey = cache.keys().next().value;
        const oldest = cache.get(oldestKey);
        cache.delete(oldestKey);
        cachedBytes = Math.max(0, cachedBytes - (oldest ? oldest.bytes : 0));
      }
      cache.set(url, entry);
      cachedBytes += entry.bytes;
    }

    function drainQueue() {
      if (destroyed) return;
      while (activeCount < MAX_PREFETCH_CONCURRENCY && queued.length > 0) {
        const job = queued.shift();
        queuedUrls.delete(job.url);
        if (cache.has(job.url) || inflight.has(job.url) || failedUrls.has(job.url)) continue;
        startPrefetchFetch(job.url, job.level);
      }
    }

    function startPrefetchFetch(url, level) {
      if (destroyed || typeof fetch !== 'function' || typeof AbortController === 'undefined') return null;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      const tStart = performance.now();
      let tFirst = tStart;
      activeCount++;

      const promise = fetch(url, { mode: 'cors', credentials: 'omit', signal: controller.signal })
        .then((res) => {
          tFirst = Math.max(tStart, performance.now());
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.arrayBuffer().then((buffer) => {
            const tEnd = Math.max(tFirst + 1, performance.now());
            return {
              buffer,
              url: res.url || url,
              code: res.status || 200,
              bytes: buffer.byteLength,
              totalMs: Math.max(2, tEnd - tStart),
              transferMs: Math.max(1, tEnd - tFirst)
            };
          });
        })
        .then((entry) => {
          if (!destroyed) storeInCache(url, entry);
          return entry;
        })
        .catch((err) => {
          if (!controller.signal.aborted && err && err.name !== 'AbortError') {
            failedUrls.add(url);
          }
          throw err;
        })
        .finally(() => {
          clearTimeout(timeoutId);
          inflight.delete(url);
          activeCount = Math.max(0, activeCount - 1);
          drainQueue();
        });

      const rec = { promise, controller, level };
      inflight.set(url, rec);
      return rec;
    }

    function enqueue(url, level) {
      if (destroyed || !url || cache.has(url) || inflight.has(url) || queuedUrls.has(url) || failedUrls.has(url)) return;
      queued.push({ url, level });
      queuedUrls.add(url);
      drainQueue();
    }

    function scheduleLookahead(frag, targetLevel, levelBitrate) {
      if (destroyed || !frag || frag.type !== 'main' || frag.byterange) return;
      if (frag.decryptdata && frag.decryptdata.uri) return;
      if (getBufferedAhead() >= 55) return;
      const frags = levelFragments.get(frag.level);
      if (!frags || !frags.length) return;
      const saveData = !!(navigator.connection && navigator.connection.saveData);
      const aheadCount = (saveData || (levelBitrate && levelBitrate >= 12000000)) ? 1 : 2;
      let queuedCount = 0;
      for (let i = 0; i < frags.length && queuedCount < aheadCount; i++) {
        const candidate = frags[i];
        if (candidate && candidate.sn > frag.sn && candidate.url && !candidate.byterange) {
          if (targetLevel >= 0 && targetLevel !== frag.level) break;
          enqueue(candidate.url, frag.level);
          queuedCount++;
        }
      }
      if (queuedCount && logFn) {
        logFn('Prefetched ' + queuedCount + ' upcoming segment(s) after sn=' + frag.sn);
      }
    }

    function clearPendingForSwitch(keepLevel) {
      queued.length = 0;
      queuedUrls.clear();
      for (const [url, rec] of inflight.entries()) {
        if (keepLevel === undefined || keepLevel === null || rec.level !== keepLevel) {
          try { rec.controller.abort(); } catch (e) {}
          inflight.delete(url);
        }
      }
    }

    function destroy() {
      destroyed = true;
      clearPendingForSwitch(null);
      cache.clear();
      levelFragments.clear();
      failedUrls.clear();
      cachedBytes = 0;
    }

    return {
      cache,
      inflight,
      levelFragments,
      takeFromCache,
      scheduleLookahead,
      clearPendingForSwitch,
      destroy
    };
  }

  function createSmartFragLoaderClass(ctrl) {
    const BaseLoader = (typeof Hls !== 'undefined' && Hls.DefaultConfig && Hls.DefaultConfig.loader)
      ? Hls.DefaultConfig.loader
      : null;

    function SmartFragLoader(config) {
      this._base = BaseLoader ? new BaseLoader(config) : null;
      this.stats = this._base ? this._base.stats : {
        aborted: false,
        loaded: 0,
        retry: 0,
        total: 0,
        chunkCount: 0,
        bwEstimate: 0,
        loading: { start: 0, first: 0, end: 0 },
        parsing: { start: 0, end: 0 },
        buffering: { start: 0, first: 0, end: 0 }
      };
      this.context = null;
      this.config = config;
      this.callbacks = null;
      this._mode = 'base';
      this._attachedUrl = null;
      this._timeoutId = null;
    }

    SmartFragLoader.prototype.load = function(context, config, callbacks) {
      this.context = context;
      this.config = config;
      this.callbacks = callbacks;
      const canHandle = ctrl &&
        context &&
        context.responseType === 'arraybuffer' &&
        !context.rangeEnd &&
        (!context.headers || Object.keys(context.headers).length === 0);

      if (canHandle) {
        const cached = ctrl.takeFromCache(context.url);
        if (cached) {
          this._mode = 'cache';
          Promise.resolve().then(() => {
            if (this.stats.aborted || !this.callbacks) return;
            const now = performance.now();
            const totalMs = Math.max(2, cached.totalMs);
            const transferMs = Math.max(1, Math.min(totalMs, cached.transferMs));
            this.stats.loading.start = now - totalMs;
            this.stats.loading.first = now - transferMs;
            this.stats.loading.end = now;
            this.stats.loaded = this.stats.total = cached.bytes;
            this.stats.bwEstimate = (cached.bytes * 8000) / totalMs;
            if (this.callbacks.onProgress) {
              this.callbacks.onProgress(this.stats, context, cached.buffer, null);
            }
            if (!this.stats.aborted && this.callbacks) {
              this.callbacks.onSuccess({ url: cached.url, data: cached.buffer, code: cached.code }, this.stats, context, null);
            }
          });
          return;
        }

        const pending = ctrl.inflight.get(context.url);
        if (pending) {
          this._mode = 'inflight';
          this._attachedUrl = context.url;
          const loadPolicy = config && config.loadPolicy;
          const maxLoadTimeMs = (loadPolicy && loadPolicy.maxLoadTimeMs) || 30000;
          this._timeoutId = setTimeout(() => {
            if (this.stats.aborted || !this.callbacks || this._mode !== 'inflight') return;
            this._mode = 'done';
            try { pending.controller.abort(); } catch (e) {}
            if (this.callbacks.onTimeout) {
              this.callbacks.onTimeout(this.stats, context, null);
            } else if (this.callbacks.onError) {
              this.callbacks.onError({ code: 0, text: 'timeout' }, context, null, this.stats);
            }
          }, maxLoadTimeMs);

          pending.promise.then((entry) => {
            clearTimeout(this._timeoutId);
            this._timeoutId = null;
            if (this.stats.aborted || !this.callbacks || this._mode !== 'inflight') return;
            this._mode = 'done';
            ctrl.takeFromCache(context.url);
            const now = performance.now();
            const totalMs = Math.max(2, entry.totalMs);
            const transferMs = Math.max(1, Math.min(totalMs, entry.transferMs));
            this.stats.loading.start = now - totalMs;
            this.stats.loading.first = now - transferMs;
            this.stats.loading.end = now;
            this.stats.loaded = this.stats.total = entry.bytes;
            this.stats.bwEstimate = (entry.bytes * 8000) / totalMs;
            if (this.callbacks.onProgress) {
              this.callbacks.onProgress(this.stats, context, entry.buffer, null);
            }
            if (!this.stats.aborted && this.callbacks) {
              this.callbacks.onSuccess({ url: entry.url, data: entry.buffer, code: entry.code }, this.stats, context, null);
            }
          }).catch(() => {
            clearTimeout(this._timeoutId);
            this._timeoutId = null;
            if (this.stats.aborted || !this.callbacks || this._mode !== 'inflight') return;
            this._mode = 'base';
            if (this._base) {
              this._base.load(context, config, callbacks);
            } else {
              this.callbacks.onError({ code: 0, text: 'prefetch fallback failed' }, context, null, this.stats);
            }
          });
          return;
        }
      }

      this._mode = 'base';
      if (this._base) {
        return this._base.load(context, config, callbacks);
      }
      if (callbacks && callbacks.onError) {
        callbacks.onError({ code: 0, text: 'No base loader available' }, context, null, this.stats);
      }
    };

    SmartFragLoader.prototype.abort = function() {
      clearTimeout(this._timeoutId);
      this._timeoutId = null;
      this.stats.aborted = true;
      if (this._mode === 'base' && this._base) {
        return this._base.abort();
      }
      if (this._mode === 'inflight' && this._attachedUrl && ctrl) {
        const pending = ctrl.inflight.get(this._attachedUrl);
        if (pending) {
          try { pending.controller.abort(); } catch (e) {}
          ctrl.inflight.delete(this._attachedUrl);
        }
      }
      this._mode = 'aborted';
      if (this.callbacks && this.callbacks.onAbort) {
        this.callbacks.onAbort(this.stats, this.context, null);
      }
    };

    SmartFragLoader.prototype.destroy = function() {
      clearTimeout(this._timeoutId);
      this._timeoutId = null;
      this.callbacks = null;
      if (this._base && typeof this._base.destroy === 'function') {
        this._base.destroy();
      }
      this.context = null;
      this.config = null;
    };

    return SmartFragLoader;
  }

  function findLevelIndexForHeight(levels, targetHeight) {
    if (!levels || !levels.length || !targetHeight) return -1;
    let exact = -1;
    let nearestBelow = -1;
    let nearestBelowHeight = -1;
    for (let i = 0; i < levels.length; i++) {
      const h = getLevelHeight(levels[i]);
      if (h === targetHeight) {
        exact = i;
        break;
      }
      if (h > 0 && h < targetHeight && h > nearestBelowHeight) {
        nearestBelowHeight = h;
        nearestBelow = i;
      }
    }
    return exact >= 0 ? exact : nearestBelow;
  }

  function findMaxNon4kLevel(levels) {
    let best = -1;
    let bestBitrate = -1;
    for (let i = 0; i < (levels || []).length; i++) {
      const h = getLevelHeight(levels[i]);
      const b = levels[i].bitrate || 0;
      if ((!h || h < 2160) && b >= bestBitrate) {
        bestBitrate = b;
        best = i;
      }
    }
    return best;
  }

  function pickStartLevel(levels) {
    if (!levels || !levels.length) return 0;
    const pref = getPreferredQuality();
    if (pref !== 'auto') {
      const prefH = parseInt(pref, 10);
      const matched = findLevelIndexForHeight(levels, prefH);
      if (matched >= 0) return matched;
    }
    // Start safely at <= 540p (<= 3 Mbps) for instant 0-second startup without initial stalls.
    let safeBest = -1;
    let safeBitrate = -1;
    let lowest = 0;
    let lowestBitrate = Infinity;
    for (let i = 0; i < levels.length; i++) {
      const h = getLevelHeight(levels[i]);
      const b = levels[i].bitrate || (h ? h * 4000 : 99999999);
      if (b < lowestBitrate) {
        lowestBitrate = b;
        lowest = i;
      }
      if ((h && h <= 540) || b <= 3000000) {
        if (b > safeBitrate) {
          safeBitrate = b;
          safeBest = i;
        }
      }
    }
    return safeBest >= 0 ? safeBest : lowest;
  }

  function stepDownHlsOnStall(hls, reason) {
    if (!hls || hls.manualLevel >= 0) return false;
    const levels = hls.levels || [];
    if (levels.length <= 1) return false;
    const active = hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel;
    if (active <= 0) return false;
    const lower = Math.max(0, active - 1);
    hls.autoLevelCapping = lower;
    hls.nextLoadLevel = lower;
    debugLog('Auto-stepping down to ' + levelLabel(levels[lower]) + ' (' + reason + ')');
    setQualityLabel(levelLabel(levels[lower]), true);
    if (prefetchCtrl) prefetchCtrl.clearPendingForSwitch(lower);
    return true;
  }

  function loadHls(src) {
    if (prefetchCtrl) prefetchCtrl.destroy();
    prefetchCtrl = createPrefetchController(video, debugLog);
    const SmartLoader = createSmartFragLoaderClass(prefetchCtrl);

    const hls = new Hls({
      enableWorker: true,
      autoStartLoad: false,
      capLevelToPlayerSize: false,
      fLoader: SmartLoader,
      backBufferLength: 30,
      maxBufferLength: 60,
      maxMaxBufferLength: 120,
      maxBufferSize: 180 * 1000 * 1000,
      maxBufferHole: 0.5,
      highBufferWatchdogPeriod: 2,
      nudgeOffset: 0.1,
      nudgeMaxRetry: 5,
      fragLoadingTimeOut: 30000,
      fragLoadingMaxRetry: 6,
      fragLoadingRetryDelay: 1000,
      manifestLoadingTimeOut: 20000,
      levelLoadingTimeOut: 20000,
      abrEwmaDefaultEstimate: 1200000,
      abrBandWidthFactor: 0.65,
      abrBandWidthUpFactor: 0.45,
      abrEwmaFastVoD: 4.0,
      abrEwmaSlowVoD: 12.0,
      abrMaxWithRealBitrate: true,
      startFragPrefetch: true
    });
    activeHls = hls;
    window.__sxvHls = hls;

    let maxNon4kIdx = -1;
    let highBwStreak = 0;
    let stallCooldownUntil = 0;
    let stallHoldTimer = null;

    function buildHlsMenu(selectedValue) {
      const levels = hls.levels || [];
      const sorted = levels.map((lvl, idx) => ({ lvl, idx, h: getLevelHeight(lvl), b: lvl.bitrate || 0 }))
        .sort((a, b) => (b.h - a.h) || (b.b - a.b));
      const opts = [{ value: 'auto', label: 'Auto (Smart)', sub: 'Adapts to speed' }];
      sorted.forEach((item) => {
        opts.push({
          value: String(item.idx),
          label: levelLabel(item.lvl),
          sub: formatBitrateBadge(item.b)
        });
      });
      renderQualityMenu(opts, selectedValue, (chosen) => {
        if (chosen.value === 'auto') {
          savePreferredQuality('auto');
          hls.currentLevel = -1;
          hls.autoLevelCapping = (maxNon4kIdx >= 0 && highBwStreak < 2) ? maxNon4kIdx : -1;
          const active = hls.currentLevel >= 0 ? hls.levels[hls.currentLevel] : hls.levels[hls.loadLevel];
          setQualityLabel(active ? levelLabel(active) : 'Auto', true);
          buildHlsMenu('auto');
        } else {
          const idx = parseInt(chosen.value, 10);
          const lvl = levels[idx];
          if (!isNaN(idx) && lvl) {
            savePreferredQuality(String(getLevelHeight(lvl) || levelLabel(lvl)));
            hls.autoLevelCapping = -1;
            hls.currentLevel = idx;
            hls.nextLoadLevel = idx;
            prefetchCtrl.clearPendingForSwitch(idx);
            setQualityLabel(levelLabel(lvl), false);
            buildHlsMenu(String(idx));
          }
        }
      });
    }

    hls.on(Hls.Events.MANIFEST_PARSED, (event, data) => {
      const levels = data.levels || hls.levels || [];
      debugLog('Manifest parsed: ' + levels.length + ' quality levels');
      levels.forEach((level, i) => {
        debugLog('  Level ' + i + ': ' + (level.height || '?') + 'p @ ' + Math.round((level.bitrate || 0) / 1000) + 'kbps');
      });

      const pref = getPreferredQuality();
      const start = pickStartLevel(levels);
      maxNon4kIdx = findMaxNon4kLevel(levels);
      hls.startLevel = start;

      if (pref !== 'auto') {
        hls.autoLevelCapping = -1;
        hls.currentLevel = start;
        setQualityLabel(levelLabel(levels[start]), false);
        buildHlsMenu(String(start));
      } else {
        if (maxNon4kIdx >= 0 && maxNon4kIdx < levels.length - 1) {
          hls.autoLevelCapping = maxNon4kIdx;
        }
        hls.currentLevel = -1;
        setQualityLabel(levelLabel(levels[start]), true);
        buildHlsMenu('auto');
      }
      hls.startLoad(0);
    });

    hls.on(Hls.Events.LEVEL_LOADED, (event, data) => {
      if (data && data.details && data.details.fragments) {
        prefetchCtrl.levelFragments.set(data.level, data.details.fragments);
      }
    });

    hls.on(Hls.Events.LEVEL_SWITCHING, (event, data) => {
      if (data && typeof data.level === 'number') {
        prefetchCtrl.clearPendingForSwitch(data.level);
      }
    });

    hls.on(Hls.Events.LEVEL_SWITCHED, (event, data) => {
      debugLog('Quality switched to level ' + data.level);
      const lvl = hls.levels && hls.levels[data.level];
      setQualityLabel(levelLabel(lvl), hls.manualLevel < 0);
    });

    hls.on(Hls.Events.FRAG_LOADING, (event, data) => {
      if (data && data.frag) {
        const target = hls.manualLevel >= 0 ? hls.manualLevel : hls.nextAutoLevel;
        const activeLvl = hls.levels && hls.levels[data.frag.level];
        prefetchCtrl.scheduleLookahead(data.frag, target, activeLvl ? activeLvl.bitrate : 0);
      }
    });

    hls.on(Hls.Events.FRAG_LOADED, (event, data) => {
      networkRetries = 0;
      if (!video.paused) {
        container.classList.remove('loading');
      }
      const frag = data && data.frag;
      const stats = data && data.frag && data.frag.stats;
      const bw = hls.bandwidthEstimate || (stats && stats.bwEstimate) || 0;
      if (frag) {
        const target = hls.manualLevel >= 0 ? hls.manualLevel : hls.nextAutoLevel;
        const activeLvl = hls.levels && hls.levels[frag.level];
        prefetchCtrl.scheduleLookahead(frag, target, activeLvl ? activeLvl.bitrate : 0);
      }
      // Unlock 4K in Auto mode only after proving sustained >= 28 Mbps over real segments
      if (hls.manualLevel < 0 && maxNon4kIdx >= 0 && Date.now() >= stallCooldownUntil) {
        const loadedBytes = (stats && stats.loaded) || 0;
        if (loadedBytes >= 400000 && bw >= 28000000) {
          highBwStreak++;
          if (highBwStreak >= 2 && hls.autoLevelCapping !== -1) {
            hls.autoLevelCapping = -1;
            debugLog('Sustained high bandwidth detected (' + Math.round(bw / 1000000) + ' Mbps), unlocked 4K auto ABR');
          }
        } else if (loadedBytes >= 250000 && bw > 0 && bw < 20000000) {
          highBwStreak = 0;
        }
      }
    });

    hls.on(Hls.Events.ERROR, function (event, data) {
      if (!data) return;
      debugLog('HLS Error: ' + data.type + ' / ' + data.details + ' (fatal: ' + data.fatal + ')');
      if (data.details === 'manifestLoadError' || data.details === 'manifestLoadTimeOut') {
        const fixed = repairClientHlsUrl(src);
        if (fixed && fixed !== src) {
          debugLog('Retrying HLS at ' + fixed);
          hls.destroy();
          loadHls(fixed);
          return;
        }
      }
      if (!data.fatal && (data.details === 'bufferStalledError' || data.details === 'fragLoadTimeOut')) {
        const now = Date.now();
        if (now >= stallCooldownUntil) {
          highBwStreak = 0;
          stallCooldownUntil = now + 20000;
          if (stepDownHlsOnStall(hls, data.details)) {
            clearTimeout(stallHoldTimer);
            stallHoldTimer = setTimeout(() => {
              if (activeHls === hls && hls.manualLevel < 0) {
                hls.autoLevelCapping = (maxNon4kIdx >= 0 && highBwStreak < 2) ? maxNon4kIdx : -1;
              }
            }, 60000);
          }
        }
      }
      if (data.fatal) {
        switch (data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            networkRetries++;
            if (networkRetries <= 4) {
              const levels = hls.levels || [];
              const safer = levels.findIndex((l) => getLevelHeight(l) && getLevelHeight(l) <= 720);
              if (safer >= 0 && hls.manualLevel < 0) {
                hls.autoLevelCapping = safer;
                hls.currentLevel = safer;
              }
              hls.startLoad();
            } else {
              showError('Video stream unavailable');
              hls.destroy();
            }
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            debugLog('Media error — drop to safe quality and recover');
            {
              const levels = hls.levels || [];
              const safer = levels.findIndex((l) => getLevelHeight(l) && getLevelHeight(l) <= 1080 && getLevelHeight(l) >= 540);
              if (safer >= 0 && hls.manualLevel < 0) {
                hls.currentLevel = safer;
                hls.autoLevelCapping = safer;
              }
            }
            hls.recoverMediaError();
            break;
          default:
            showError('HLS fatal error: ' + data.details);
            hls.destroy();
            break;
        }
      }
    });

    hls.on(Hls.Events.DESTROYING, () => {
      clearTimeout(stallHoldTimer);
      if (prefetchCtrl) prefetchCtrl.destroy();
    });

    hls.loadSource(src);
    hls.attachMedia(video);
    setQualityLabel('Auto', true);
  }

  function setupDirectMp4Playback(defaultSrc) {
    video.preload = 'auto';
    const opts = [];
    const seenUrls = new Set();
    const downloads = (videoMeta && videoMeta.downloads && typeof videoMeta.downloads === 'object') ? videoMeta.downloads : {};
    const order = ['4K', '1080p', '720p', '480p'];
    order.forEach((key) => {
      const u = downloads[key];
      if (u && typeof u === 'string' && !seenUrls.has(u)) {
        seenUrls.add(u);
        opts.push({
          value: key,
          label: key + (u === defaultSrc ? ' (Default)' : ''),
          sub: u === defaultSrc ? 'Original' : 'Alt stream',
          url: u
        });
      }
    });
    if (!seenUrls.has(defaultSrc)) {
      opts.unshift({
        value: 'default',
        label: 'Original',
        sub: 'Direct MP4',
        url: defaultSrc
      });
    }

    let currentVal = (opts.find((o) => o.url === defaultSrc) || opts[0]).value;
    let initialUrl = defaultSrc;
    const pref = getPreferredQuality();
    if (pref !== 'auto') {
      const prefLabel = parseInt(pref, 10) >= 2160 ? '4K' : pref + 'p';
      const match = opts.find((o) => o.value === prefLabel);
      if (match) {
        currentVal = match.value;
        initialUrl = match.url;
      }
    }

    function refreshMp4Menu() {
      const currentOpt = opts.find((o) => o.value === currentVal) || opts[0];
      setQualityLabel(currentOpt.value === 'default' ? 'Direct' : currentOpt.value, false);
      renderQualityMenu(opts, currentVal, (chosen) => {
        if (!chosen || !chosen.url || chosen.value === currentVal) return;
        currentVal = chosen.value;
        if (chosen.value === 'default') {
          savePreferredQuality('auto');
        } else {
          savePreferredQuality(chosen.value === '4K' ? '2160' : chosen.value.replace('p', ''));
        }
        const resumeTime = video.currentTime || 0;
        const shouldPlay = !video.paused && !video.ended;
        container.classList.add('loading');
        const onLoadedMeta = () => {
          video.removeEventListener('loadedmetadata', onLoadedMeta);
          if (resumeTime > 0 && isFinite(video.duration)) {
            try { video.currentTime = Math.min(resumeTime, Math.max(0, video.duration - 0.5)); } catch (e) {}
          }
          if (shouldPlay) video.play().catch(() => {});
        };
        video.addEventListener('loadedmetadata', onLoadedMeta);
        video.src = chosen.url;
        video.load();
        refreshMp4Menu();
      });
    }

    video.src = initialUrl;
    refreshMp4Menu();
  }

  function repairClientHlsUrl(src) {
    try {
      const u = new URL(src);
      const poster = (video && video.getAttribute('poster')) || '';
      if (!poster) return '';
      const t = new URL(poster);
      const vSegs = decodeURIComponent(u.pathname).split('/').filter(Boolean);
      const tSegs = decodeURIComponent(t.pathname).split('/').filter(Boolean);
      if (vSegs.length && tSegs.includes(vSegs[0]) && tSegs[0] !== vSegs[0]) {
        const idx = tSegs.indexOf(vSegs[0]);
        const prefix = tSegs.slice(0, idx).map(encodeURIComponent).join('/');
        u.pathname = '/' + prefix + u.pathname;
        return u.toString();
      }
    } catch (err) {}
    return '';
  }

  let networkRetries = 0;

  if (videoSrc && videoSrc.includes('.m3u8')) {
    if (typeof Hls !== 'undefined' && Hls.isSupported()) {
      debugLog('Using hls.js for HLS playback');
      loadHls(videoSrc);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      debugLog('Using Safari native HLS');
      video.preload = 'auto';
      video.src = videoSrc;
      setQualityLabel('Auto', true);
    } else {
      showError("Your browser does not support HLS video");
    }
  } else if (videoSrc) {
    debugLog('Using direct MP4 playback');
    setupDirectMp4Playback(videoSrc);
  } else {
    showError("No video URL provided");
  }

  function formatTime(seconds) {
    if (isNaN(seconds)) return '0:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  async function togglePlay() {
    if (isPrerollActive) {
      const adVid = document.getElementById('sxv-preroll-video');
      if (adVid) {
        if (adVid.paused) adVid.play();
        else adVid.pause();
      }
      return;
    }

    if (!prerollHandled) {
      prerollHandled = true;
      container.classList.add('loading');

      let adData = { hasAd: false };
      try {
        adData = await Promise.race([
          prerollAdPromise,
          new Promise(r => setTimeout(() => r({ hasAd: false }), 2500))
        ]);
      } catch (e) {
        adData = { hasAd: false };
      }

      if (adData && adData.hasAd && (adData.mediaUrl || adData.fallbackMediaUrl || adData.proxyMediaUrl)) {
        debugLog('Playing VAST Pre-roll ad: ' + (adData.mediaUrl || adData.fallbackMediaUrl || adData.proxyMediaUrl));
        playPrerollAd(adData, () => {
          isPrerollActive = false;
          startActualPlayback();
        });
        return;
      } else {
        debugLog('No VAST ad available, playing video directly');
      }
    }

    if (video.paused) {
      startActualPlayback();
    } else {
      video.pause();
      container.classList.remove('loading');
      updatePlayBtn();
    }
  }

  function playPrerollAd(adData, onComplete) {
    const candidates = [adData.mediaUrl, adData.fallbackMediaUrl, adData.proxyMediaUrl]
      .filter((u, idx, arr) => typeof u === 'string' && u.length > 0 && arr.indexOf(u) === idx);
    if (!candidates.length) {
      onComplete();
      return;
    }

    isPrerollActive = true;
    container.classList.add('loading');
    container.classList.remove('paused');

    const existing = document.getElementById('sxv-preroll');
    if (existing) existing.remove();

    const initialDur = (adData.duration && Number(adData.duration) > 0) ? Number(adData.duration) : null;
    const prerollOverlay = document.createElement('div');
    prerollOverlay.id = 'sxv-preroll';
    prerollOverlay.className = 'sxv-preroll-overlay sxv-preroll-preparing';

    prerollOverlay.innerHTML = `
      <video id="sxv-preroll-video" class="sxv-preroll-video" playsinline webkit-playsinline preload="auto"></video>
      <div class="sxv-preroll-topbar">
        <span class="sxv-preroll-badge" id="sxv-preroll-badge">${initialDur ? `Ad · ${initialDur}s` : 'Ad'}</span>
        ${adData.clickUrl ? `<a href="${encodeURI(adData.clickUrl)}" target="_blank" rel="noopener noreferrer" class="sxv-preroll-cta" id="sxv-preroll-cta">Visit Sponsor ↗</a>` : ''}
      </div>
      <div class="sxv-preroll-bottombar">
        <button type="button" class="sxv-preroll-sound-btn" id="sxv-preroll-sound-btn" title="Toggle Sound">
          <svg id="sxv-ad-vol-on" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>
          <svg id="sxv-ad-vol-off" style="display:none;" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm4.5 9l-1.27 1.27L3 5.27 4.27 4 19 18.73 21 21zM12 4L9.91 6.09 12 8.18V4z"/></svg>
        </button>
        <div class="sxv-preroll-skip-container" id="sxv-preroll-skip-container"></div>
      </div>
    `;

    container.appendChild(prerollOverlay);

    const adVideo = prerollOverlay.querySelector('#sxv-preroll-video');
    const badge = prerollOverlay.querySelector('#sxv-preroll-badge');
    const ctaBtn = prerollOverlay.querySelector('#sxv-preroll-cta');
    const soundBtn = prerollOverlay.querySelector('#sxv-preroll-sound-btn');
    const volOnIcon = prerollOverlay.querySelector('#sxv-ad-vol-on');
    const volOffIcon = prerollOverlay.querySelector('#sxv-ad-vol-off');
    const skipContainer = prerollOverlay.querySelector('#sxv-preroll-skip-container');

    function pingBeacons(urls) {
      if (!Array.isArray(urls)) return;
      urls.forEach(url => {
        if (!url) return;
        try {
          const img = new Image();
          img.referrerPolicy = 'no-referrer-when-downgrade';
          img.src = url;
        } catch (e) {}
      });
    }

    let finished = false;
    let sourceIdx = 0;
    let attemptId = 0;
    let hasVideoFrame = false;
    let lastProgressAt = Date.now();
    let lastObservedTime = 0;
    let sourceTimer = null;
    let stallWatchdog = null;

    function clearSourceTimers() {
      if (sourceTimer) { clearTimeout(sourceTimer); sourceTimer = null; }
      if (stallWatchdog) { clearInterval(stallWatchdog); stallWatchdog = null; }
    }

    function finishPreroll() {
      if (finished) return;
      finished = true;
      clearInterval(skipInterval);
      clearSourceTimers();
      container.classList.remove('loading');
      try {
        adVideo.pause();
        adVideo.removeAttribute('src');
        adVideo.load();
      } catch (e) {}
      if (prerollOverlay && prerollOverlay.parentNode) {
        prerollOverlay.parentNode.removeChild(prerollOverlay);
      }
      isPrerollActive = false;
      onComplete();
    }

    function revealAdOverlay() {
      if (finished || hasVideoFrame) return;
      if (adVideo.readyState >= 2 && adVideo.videoWidth > 0 && adVideo.videoHeight > 0) {
        hasVideoFrame = true;
        clearTimeout(sourceTimer);
        sourceTimer = null;
        container.classList.remove('loading');
        prerollOverlay.classList.remove('sxv-preroll-preparing');
      }
    }

    function tryNextSourceOrFinish(reason) {
      if (finished) return;
      clearSourceTimers();
      sourceIdx++;
      if (sourceIdx < candidates.length) {
        console.warn('[StreamX VAST] ' + reason + '; trying fallback source #' + sourceIdx);
        loadSourceAt(sourceIdx);
      } else {
        console.warn('[StreamX VAST] ' + reason + '; bypassing to content');
        finishPreroll();
      }
    }

    function updateSoundIcons() {
      if (adVideo.muted || adVideo.volume === 0) {
        volOnIcon.style.display = 'none';
        volOffIcon.style.display = 'block';
      } else {
        volOnIcon.style.display = 'block';
        volOffIcon.style.display = 'none';
      }
    }

    soundBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      adVideo.muted = !adVideo.muted;
      updateSoundIcons();
    });

    function onAdClick(e) {
      e.stopPropagation();
      pingBeacons(adData.clickTracking);
      if (adData.clickUrl) {
        window.open(adData.clickUrl, '_blank', 'noopener,noreferrer');
      }
      if (!adVideo.paused) adVideo.pause();
    }

    adVideo.addEventListener('click', onAdClick);
    if (ctaBtn) {
      ctaBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        pingBeacons(adData.clickTracking);
      });
    }

    let skipRemaining = Math.max(1, parseInt(adData.skipSeconds, 10) || 5);
    function updateSkipUI() {
      if (skipRemaining > 0) {
        skipContainer.innerHTML = `<span class="sxv-skip-badge">Skip Ad in ${skipRemaining}s</span>`;
      } else {
        skipContainer.innerHTML = `<button type="button" class="sxv-skip-btn" id="sxv-skip-btn">Skip Ad ⏭</button>`;
        const skipBtn = skipContainer.querySelector('#sxv-skip-btn');
        if (skipBtn) {
          skipBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            finishPreroll();
          });
        }
      }
    }
    updateSkipUI();

    const skipInterval = setInterval(() => {
      if (hasVideoFrame && !adVideo.paused && adVideo.readyState >= 2 && adVideo.currentTime > 0) {
        skipRemaining--;
        updateSkipUI();
        if (skipRemaining <= 0) {
          clearInterval(skipInterval);
        }
      }
    }, 1000);

    function updateBadge() {
      if (!badge) return;
      const dur = (adVideo.duration && isFinite(adVideo.duration) && adVideo.duration > 0)
        ? adVideo.duration
        : initialDur;
      if (dur) {
        const rem = Math.max(0, Math.ceil(dur - (adVideo.currentTime || 0)));
        badge.textContent = `Ad · ${rem}s`;
      } else {
        badge.textContent = 'Ad';
      }
    }

    let impFired = false;
    adVideo.addEventListener('loadedmetadata', () => {
      updateBadge();
      if (adVideo.readyState >= 2 && (adVideo.videoWidth === 0 || adVideo.videoHeight === 0)) {
        tryNextSourceOrFinish('Ad video has no video track');
      }
    });
    adVideo.addEventListener('loadeddata', () => {
      if (adVideo.videoWidth === 0 || adVideo.videoHeight === 0) {
        tryNextSourceOrFinish('Ad video loaded with zero frame dimensions');
        return;
      }
      revealAdOverlay();
    });
    adVideo.addEventListener('canplay', revealAdOverlay);
    adVideo.addEventListener('playing', () => {
      if (adVideo.readyState >= 2 && (adVideo.videoWidth === 0 || adVideo.videoHeight === 0)) {
        tryNextSourceOrFinish('Ad playback started without video track');
        return;
      }
      revealAdOverlay();
      lastProgressAt = Date.now();
      if (!impFired) {
        impFired = true;
        pingBeacons(adData.impressions);
      }
    });

    adVideo.addEventListener('timeupdate', () => {
      if (adVideo.currentTime > lastObservedTime + 0.01) {
        lastObservedTime = adVideo.currentTime;
        lastProgressAt = Date.now();
        if (adVideo.videoWidth > 0) revealAdOverlay();
      }
      updateBadge();
    });

    adVideo.addEventListener('ended', finishPreroll);
    adVideo.addEventListener('error', () => {
      if (finished || !adVideo.getAttribute('src')) return;
      tryNextSourceOrFinish('Ad video playback error');
    });

    function loadSourceAt(idx) {
      if (finished) return;
      const myAttempt = ++attemptId;
      hasVideoFrame = false;
      lastObservedTime = 0;
      lastProgressAt = Date.now();
      container.classList.add('loading');
      prerollOverlay.classList.add('sxv-preroll-preparing');

      clearSourceTimers();
      sourceTimer = setTimeout(() => {
        if (finished || myAttempt !== attemptId) return;
        if (!hasVideoFrame || adVideo.readyState < 2 || adVideo.videoWidth === 0) {
          tryNextSourceOrFinish('Ad video failed to render frame within 3.5s');
        }
      }, 3500);

      stallWatchdog = setInterval(() => {
        if (finished || myAttempt !== attemptId) return;
        if (hasVideoFrame && !adVideo.paused && (Date.now() - lastProgressAt) > 6000) {
          console.warn('[StreamX VAST] Ad video stalled mid-playback, bypassing to content');
          finishPreroll();
        }
      }, 1000);

      adVideo.src = candidates[idx];
      adVideo.volume = video.volume || 1;
      adVideo.muted = video.muted;
      updateSoundIcons();
      adVideo.load();

      const playPromise = adVideo.play();
      if (playPromise !== undefined) {
        playPromise.catch(err => {
          if (finished || myAttempt !== attemptId) return;
          if (err && err.name === 'NotAllowedError') {
            debugLog('Ad play unmuted blocked (' + err.name + '), falling back to muted');
            adVideo.muted = true;
            adVideo.setAttribute('muted', '');
            adVideo.defaultMuted = true;
            updateSoundIcons();
            adVideo.play().catch(() => {
              if (myAttempt === attemptId) tryNextSourceOrFinish('Ad muted playback blocked');
            });
          } else if (err && err.name !== 'AbortError') {
            tryNextSourceOrFinish('Ad play rejected (' + (err.name || 'error') + ')');
          }
        });
      }
    }

    loadSourceAt(0);
  }


  function startActualPlayback() {
    debugLog('Play requested, readyState: ' + video.readyState);
    container.classList.add('loading');
    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise.then(() => {
        container.classList.remove('loading');
        updatePlayBtn();
      }).catch(e => {
        container.classList.remove('loading');
        debugLog('Play failed: ' + e.name + ' - ' + e.message);
        if (e.name === 'NotAllowedError') {
          video.muted = true;
          updateVolumeIcon();
          video.play().then(() => {
            container.classList.remove('loading');
            updatePlayBtn();
          }).catch(() => {
            container.classList.remove('loading');
            showError("Tap to play");
          });
        }
      });
    }
  }

  function clearWaitStallTimer() {
    if (waitStallTimer) {
      clearTimeout(waitStallTimer);
      waitStallTimer = null;
    }
  }

  video.addEventListener('seeking', () => {
    clearWaitStallTimer();
    if (prefetchCtrl) prefetchCtrl.clearPendingForSwitch(null);
  });

  video.addEventListener('pause', clearWaitStallTimer);
  video.addEventListener('ended', clearWaitStallTimer);

  video.addEventListener('waiting', () => {
    debugLog('Video buffering...');
    if (!video.paused && video.readyState < 3) {
      container.classList.add('loading');
      clearWaitStallTimer();
      const stallPos = video.currentTime;
      waitStallTimer = setTimeout(() => {
        waitStallTimer = null;
        if (video.paused || video.seeking || video.ended || video.readyState >= 3) return;
        if (Math.abs(video.currentTime - stallPos) > 0.2) return;
        if (activeHls) {
          stepDownHlsOnStall(activeHls, 'playback waiting > 3.5s');
        } else if (video.buffered) {
          // Nudge past tiny MP4 keyframe/audio gap if buffered ahead already exists
          for (let i = 0; i < video.buffered.length; i++) {
            if (video.buffered.start(i) <= stallPos && video.buffered.end(i) > stallPos + 0.5) {
              try { video.currentTime = stallPos + 0.08; } catch (e) {}
              break;
            }
          }
        }
      }, 3500);
    }
  });

  video.addEventListener('playing', () => {
    debugLog('Video playing');
    clearWaitStallTimer();
    container.classList.remove('loading');
    updatePlayBtn();
  });

  video.addEventListener('canplay', () => {
    debugLog('canplay fired, readyState: ' + video.readyState);
    if (!video.paused) {
      clearWaitStallTimer();
      container.classList.remove('loading');
    }
    updatePlayBtn();
  });

  video.addEventListener('canplaythrough', () => {
    if (!video.paused) {
      clearWaitStallTimer();
      container.classList.remove('loading');
    }
    updatePlayBtn();
  });

  video.addEventListener('timeupdate', () => {
    if (!video.paused && container.classList.contains('loading')) {
      container.classList.remove('loading');
    }
    if (!isScrubbing && video.duration) {
      currentTimeDisplay.textContent = formatTime(video.currentTime);
      progressFilled.style.width = `${(video.currentTime / video.duration) * 100}%`;
    }
  });

  function updatePlayBtn() {
    if (video.paused) {
      playIcon.classList.remove('hidden');
      pauseIcon.classList.add('hidden');
      container.classList.add('paused');
    } else {
      playIcon.classList.add('hidden');
      pauseIcon.classList.remove('hidden');
      container.classList.remove('paused');
    }
  }

  // Ensure play button is visible on load
  container.classList.add('paused');

  let isTouchDevice = false;
  container.addEventListener('touchstart', () => {
    isTouchDevice = true;
  }, { passive: true });

  playPauseBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePlay();
    resetHideTimer();
  });
  bigPlayBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePlay();
    resetHideTimer();
  });
  video.addEventListener('click', () => {
    if (isTouchDevice && !video.paused && !container.classList.contains('active')) {
      resetHideTimer();
      return;
    }
    togglePlay();
    resetHideTimer();
  });
  video.addEventListener('play', () => {
    updatePlayBtn();
    resetHideTimer();
  });
  video.addEventListener('pause', updatePlayBtn);

  video.addEventListener('loadedmetadata', () => {
    durationDisplay.textContent = formatTime(video.duration);
  });

  let isScrubbing = false;

  function hoverPos(e) {
    const rect = progressContainer.getBoundingClientRect();
    if (!rect.width) return 0;
    const clientX = (e.touches && e.touches[0]) ? e.touches[0].clientX
      : (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0].clientX
      : e.clientX;
    if (typeof clientX !== 'number' || isNaN(clientX)) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }

  progressContainer.addEventListener('mousemove', (e) => {
    const pos = hoverPos(e);
    const rect = progressContainer.getBoundingClientRect();
    if (previewTooltip) {
      previewTooltip.style.left = `${pos * rect.width}px`;
      previewTooltip.classList.add('is-visible');
    }
    if (previewTimeDisplay) previewTimeDisplay.textContent = formatTime((video.duration || 0) * pos);
  });
  progressContainer.addEventListener('mouseenter', () => {
    if (previewTooltip) previewTooltip.classList.add('is-visible');
  });
  progressContainer.addEventListener('mouseleave', () => {
    if (previewTooltip) previewTooltip.classList.remove('is-visible');
  });

  function scrub(e, updateVideo) {
    const pos = hoverPos(e);
    if (isScrubbing) {
      progressFilled.style.width = `${pos * 100}%`;
      if (video.duration) currentTimeDisplay.textContent = formatTime(pos * video.duration);
    }
    if (video.duration && updateVideo && isFinite(pos)) {
      video.currentTime = pos * video.duration;
    }
  }

  progressContainer.addEventListener('mousedown', (e) => { isScrubbing = true; scrub(e, true); });
  document.addEventListener('mousemove', (e) => { if (isScrubbing) scrub(e, false); });
  document.addEventListener('mouseup', (e) => { if (isScrubbing) { scrub(e, true); isScrubbing = false; } });

  progressContainer.addEventListener('touchstart', (e) => {
    isScrubbing = true;
    resetHideTimer();
    scrub(e, false);
  }, { passive: true });
  progressContainer.addEventListener('touchmove', (e) => {
    if (!isScrubbing) return;
    resetHideTimer();
    scrub(e, false);
  }, { passive: true });
  progressContainer.addEventListener('touchend', (e) => {
    if (isScrubbing) {
      scrub(e, true);
      isScrubbing = false;
      if (previewTooltip) previewTooltip.classList.remove('is-visible');
    }
  });

  rewindBtn.addEventListener('click', () => {
    video.currentTime = Math.max(0, (video.currentTime || 0) - 10);
    resetHideTimer();
  });
  forwardBtn.addEventListener('click', () => {
    if (video.duration) video.currentTime = Math.min(video.duration, (video.currentTime || 0) + 10);
    resetHideTimer();
  });

  function toggleMute() {
    video.muted = !video.muted;
    volumeSlider.value = video.muted ? 0 : video.volume;
    updateVolumeIcon();
    resetHideTimer();
  }
  function updateVolumeIcon() {
    const muted = video.muted || video.volume === 0;
    volumeIcon.classList.toggle('hidden', muted);
    muteIcon.classList.toggle('hidden', !muted);
  }
  muteBtn.addEventListener('click', toggleMute);
  volumeSlider.addEventListener('input', (e) => {
    video.volume = e.target.value;
    video.muted = e.target.value === '0';
    updateVolumeIcon();
  });

  function toggleFullscreen() {
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement || video.webkitDisplayingFullscreen);
    if (!isFs) {
      if (container.requestFullscreen) container.requestFullscreen();
      else if (container.webkitRequestFullscreen) container.webkitRequestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    } else {
      if (document.exitFullscreen) document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      else if (video.webkitExitFullscreen) video.webkitExitFullscreen();
    }
  }
  function onFullscreenChange() {
    const fs = !!(document.fullscreenElement || document.webkitFullscreenElement || video.webkitDisplayingFullscreen);
    fullscreenIcon.classList.toggle('hidden', fs);
    exitFullscreenIcon.classList.toggle('hidden', !fs);
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  video.addEventListener('webkitbeginfullscreen', onFullscreenChange);
  video.addEventListener('webkitendfullscreen', onFullscreenChange);
  fullscreenBtn.addEventListener('click', toggleFullscreen);
  video.addEventListener('dblclick', toggleFullscreen);
  video.addEventListener('loadeddata', updatePlayBtn);
  video.addEventListener('canplay', updatePlayBtn);

  const speeds = [1, 1.25, 1.5, 2, 0.5];
  let speedIndex = 0;
  speedBtn.addEventListener('click', () => {
    speedIndex = (speedIndex + 1) % speeds.length;
    video.playbackRate = speeds[speedIndex];
    speedBtn.textContent = `${speeds[speedIndex]}x`;
    resetHideTimer();
  });

  document.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement && document.activeElement.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
    if (isPrerollActive) {
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      }
      return;
    }
    switch (e.key.toLowerCase()) {
      case ' ': case 'k': e.preventDefault(); togglePlay(); break;
      case 'f': e.preventDefault(); toggleFullscreen(); break;
      case 'm': e.preventDefault(); toggleMute(); break;
      case 'arrowleft': e.preventDefault(); video.currentTime = Math.max(0, (video.currentTime || 0) - 10); break;
      case 'arrowright': e.preventDefault(); if (video.duration) video.currentTime = Math.min(video.duration, (video.currentTime || 0) + 10); break;
      case 'arrowup':
        e.preventDefault();
        video.volume = Math.min(1, video.volume + 0.1);
        video.muted = false;
        volumeSlider.value = video.volume;
        updateVolumeIcon();
        break;
      case 'arrowdown':
        e.preventDefault();
        video.volume = Math.max(0, video.volume - 0.1);
        if (video.volume === 0) video.muted = true;
        volumeSlider.value = video.volume;
        updateVolumeIcon();
        break;
    }
  });

  let hideTimeout;
  function resetHideTimer() {
    container.classList.add('active');
    clearTimeout(hideTimeout);
    hideTimeout = setTimeout(() => {
      if (!video.paused) container.classList.remove('active');
    }, 3000);
  }
  container.addEventListener('mousemove', resetHideTimer);
  container.addEventListener('mouseleave', () => {
    if (!video.paused) container.classList.remove('active');
  });

  updatePlayBtn();
  updateVolumeIcon();
};
