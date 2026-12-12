
// ==UserScript==
// @name         同济培训播放器增强 Pro
// @namespace    local.tongji.player.enhancer
// @version      2.5.0
// @description  最高16倍速、P2P速度兼容、首集自动播放、自动下一集、后台恢复与音量控制
// @match        https://rdjy.tongji.edu.cn/jjfz/play*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const VERSION = '2.5.0';
  const RATE_KEY = 'tj_player_enhancer_rate_v1';
  const VOLUME_KEY = 'tj_player_enhancer_volume_v1';
  const NEXT_KEY = 'tj_player_auto_next_v2';
  const RESUME_KEY = 'tj_player_auto_resume_v2';
  const FIRST_AUTOPLAY_KEY = 'tj_player_auto_start_first_v1';
  const PENDING_KEY = 'tj_player_pending_autoplay_v23';
  const RATES = [
    0.5, 0.75,
    1, 1.25, 1.5, 1.75,
    2, 2.5, 3, 4,
    5, 6, 8, 10, 12, 16
];

  const readNumber = (key, fallback, min, max) => {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };

  const readBoolean = (key, fallback) => {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === 'true';
  };

  let selectedRate = readNumber(RATE_KEY, 2, 0.25, 16);
  let selectedVolume = readNumber(VOLUME_KEY, 0, 0, 1);
  let autoNext = readBoolean(NEXT_KEY, true);
  let autoResume = readBoolean(RESUME_KEY, true);
  let autoStartFirst = readBoolean(FIRST_AUTOPLAY_KEY, true);

  let currentVideo = null;
  let host = null;
  let ui = null;
  let statusMessage = '增强脚本已启动';
  let lastKnownPlaying = false;
  let resumeWanted = false;
  let handledEndVideo = null;
  let autoStartNextOnLoad = false;
  let autoStartAttempts = 0;
  let autoStartTimer = null;
  let firstAutoplayTimer = null;
  let firstAutoplayAttempts = 0;
  let firstAutoplayInFlight = false;
  let firstAutoplayDone = false;
  let resumeTimer = null;
  // 后台持续播放管理
  let playbackIntent = false;
  let backgroundRetryTimer = null;
  let backgroundRetryCount = 0;
  let resumeInFlight = false;
  let navigationTimer = null;
  let rateCorrectionTimer = null;
  let applyingRate = false;
  let lastRateMismatch = '';
  const p2pRateGuardStates = new WeakMap();

  const formatTime = value => {
    if (!Number.isFinite(value) || value < 0) return '--:--';
    const s = Math.floor(value);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

  const normalizeText = value =>
    String(value || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');

  const currentRid = () =>
    new URL(location.href).searchParams.get('r_id');

  // ==============================
  // 通用状态和定时器
  // ==============================

  function setStatus(message) {
    statusMessage = message;
    if (ui) ui.status.textContent = message;
  }

  function clearTimer(name) {
    if (name === 'resume' && resumeTimer !== null) clearTimeout(resumeTimer);
    if (name === 'autostart' && autoStartTimer !== null) clearTimeout(autoStartTimer);
    if (name === 'firstAutoplay' && firstAutoplayTimer !== null) clearTimeout(firstAutoplayTimer);
    if (name === 'navigation' && navigationTimer !== null) clearTimeout(navigationTimer);
    if (name === 'rate' && rateCorrectionTimer !== null) clearTimeout(rateCorrectionTimer);

    if (name === 'resume') resumeTimer = null;
    if (name === 'autostart') autoStartTimer = null;
    if (name === 'firstAutoplay') firstAutoplayTimer = null;
    if (name === 'navigation') navigationTimer = null;
    if (name === 'rate') rateCorrectionTimer = null;
  }

  // ==============================
  // 悬浮控制面板
  // ==============================

  function createPanel() {
    if (host) return;

    host = document.createElement('div');
    host.id = 'tj-player-enhancer-host';

    Object.assign(host.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483647'
    });

    const shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        :host{all:initial}
        *{box-sizing:border-box}
        .panel{
          width:330px;
          padding:13px;
          color:#f3f4f6;
          background:rgba(20,24,33,.97);
          border:1px solid rgba(255,255,255,.16);
          border-radius:12px;
          box-shadow:0 8px 30px rgba(0,0,0,.35);
          font:13px/1.5 system-ui,sans-serif
        }
        .head{
          display:flex;
          justify-content:space-between;
          align-items:center;
          margin-bottom:12px
        }
        .title{font-weight:700;font-size:15px}
        .sub{color:#aab3c2;font-size:11px}
        button{
          color:#e8edf5;
          background:#30394a;
          border:1px solid #4a5568;
          border-radius:7px;
          padding:7px 9px;
          cursor:pointer;
          font:inherit
        }
        button:hover{background:#43516a}
        button.active{background:#2563eb;color:white}
        .rates{
          display:grid;
          grid-template-columns:repeat(4,1fr);
          gap:6px;
          margin:8px 0 13px
        }
        .line{
          display:flex;
          justify-content:space-between;
          align-items:center;
          gap:8px;
          margin:10px 0
        }
        input[type=range]{
          width:140px;
          accent-color:#60a5fa
        }
        .toggle{
          display:flex;
          align-items:center;
          gap:8px;
          cursor:pointer
        }
        .toggle input{accent-color:#3b82f6}
        .progress{
          height:5px;
          background:#3b4556;
          border-radius:10px;
          overflow:hidden
        }
        .bar{
          height:100%;
          width:0%;
          background:#60a5fa
        }
        .status{
          padding:8px;
          margin-top:10px;
          background:#293447;
          border-radius:7px;
          color:#bfdbfe;
          font-size:11px;
          overflow-wrap:anywhere
        }
        .playNow{
          width:100%;
          margin-top:8px;
          background:#2563eb
        }
        .collapsed .body{display:none}
        .foot{
          color:#8995a8;
          font-size:10px;
          margin-top:10px
        }
      </style>

      <section class="panel" id="panel">
        <div class="head">
          <div>
            <div class="title">同济培训播放器增强 Pro</div>
            <div class="sub">Version ${VERSION}</div>
          </div>
          <button id="collapse">−</button>
        </div>

        <div class="body">
          <div class="sub">播放速度</div>

          <div class="rates" id="rates">
            ${RATES.map(r =>
              `<button data-rate="${r}">${r}x</button>`
            ).join('')}
          </div>

          <div class="line">
            <span>音量</span>
            <input id="volume" type="range"
              min="0" max="100"
              value="${Math.round(selectedVolume * 100)}">
            <strong id="volumeText">
              ${Math.round(selectedVolume * 100)}%
            </strong>
          </div>

          <div class="line">
            <label class="toggle">
              <input id="autoStartFirst" type="checkbox">
              首次进入课程自动播放
            </label>
          </div>

          <div class="line">
            <label class="toggle">
              <input id="autoNext" type="checkbox">
              自动播放下一集
            </label>
          </div>

          <div class="line">
            <label class="toggle">
              <input id="autoResume" type="checkbox">
              后台暂停时自动恢复
            </label>
          </div>

          <div class="line">
            <span>播放器</span>
            <strong id="playerState">等待播放器</strong>
          </div>

          <div class="line">
            <span>进度</span>
            <strong id="time">--:-- / --:--</strong>
          </div>

          <div class="progress">
            <div class="bar" id="bar"></div>
          </div>

          <button class="playNow" id="playNow">
            立即播放当前视频
          </button>

          <div class="status" id="status">
            增强脚本已启动
          </div>

          <div class="foot">
            支持首集自动启动、自动下一集与后台恢复。
            倍速状态显示实际速度和目标速度。
          </div>
        </div>
      </section>
    `;

    const get = id => shadow.getElementById(id);

    ui = {
      panel: get('panel'),
      collapse: get('collapse'),
      rates: get('rates'),
      volume: get('volume'),
      volumeText: get('volumeText'),
      autoStartFirst: get('autoStartFirst'),
      autoNext: get('autoNext'),
      autoResume: get('autoResume'),
      playerState: get('playerState'),
      time: get('time'),
      bar: get('bar'),
      status: get('status'),
      playNow: get('playNow')
    };

    ui.rates.addEventListener('click', event => {
      const button = event.target.closest('button[data-rate]');
      if (button) setRate(Number(button.dataset.rate));
    });

    ui.volume.addEventListener('input', () => {
      setVolume(Number(ui.volume.value) / 100);
    });

    ui.autoStartFirst.checked = autoStartFirst;
    ui.autoNext.checked = autoNext;
    ui.autoResume.checked = autoResume;

    ui.autoStartFirst.addEventListener('change', () => {
      autoStartFirst = ui.autoStartFirst.checked;
      localStorage.setItem(FIRST_AUTOPLAY_KEY, String(autoStartFirst));

      if (!autoStartFirst) {
        clearTimer('firstAutoplay');
        firstAutoplayDone = true;
        setStatus('首次进入课程自动播放已关闭');
      } else if (currentVideo && currentVideo.paused && !autoStartNextOnLoad) {
        firstAutoplayDone = false;
        firstAutoplayAttempts = 0;
        scheduleFirstAutoplay(currentVideo, 250);
      }
    });

    ui.autoNext.addEventListener('change', () => {
      autoNext = ui.autoNext.checked;
      localStorage.setItem(NEXT_KEY, String(autoNext));
      setStatus(`自动下一集：${autoNext ? '已开启' : '已关闭'}`);
    });

    ui.autoResume.addEventListener('change', () => {
      autoResume = ui.autoResume.checked;
      localStorage.setItem(RESUME_KEY, String(autoResume));

      if (!autoResume) {
        resumeWanted = false;
        clearTimer('resume');
        stopBackgroundRetry();
        resumeInFlight = false;
        setStatus('后台自动恢复已关闭');
      } else {
        setStatus('后台暂停时自动恢复已开启');
        if (currentVideo && currentVideo.paused &&
            playbackIntent && !currentVideo.ended) {
          resumeWanted = true;
          scheduleResume(currentVideo, 200);
          if (isPageInactive()) startBackgroundRetry(currentVideo);
        }
      }
    });

    ui.collapse.addEventListener('click', () => {
      const collapsed = ui.panel.classList.toggle('collapsed');
      ui.collapse.textContent = collapsed ? '+' : '−';
    });

    ui.playNow.addEventListener('click', () => {
      if (currentVideo) manualPlay(currentVideo);
    });

    document.documentElement.appendChild(host);
    refreshRateButtons();
    refreshUI();
  }

  // ==============================
  // 倍速和音量
  // ==============================

  function refreshRateButtons() {
    if (!ui) return;

    ui.rates.querySelectorAll('button[data-rate]').forEach(button => {
      button.classList.toggle(
        'active',
        Number(button.dataset.rate) === selectedRate
      );
    });
  }

  function applyRate(video, announce = false) {
    if (!video || video !== currentVideo || !video.isConnected) return false;

    const target = selectedRate;

    try {
      if (Math.abs(video.playbackRate - target) > 0.01) {
        applyingRate = true;
        video.defaultPlaybackRate = target;
        video.playbackRate = target;
      }
    } catch (error) {
      console.warn('[同济增强] 设置倍速失败', error);
    } finally {
      applyingRate = false;
    }

    const actual = Number(video.playbackRate);
    const ok = Number.isFinite(actual) &&
      Math.abs(actual - target) <= 0.01;

    if (announce) {
      if (ok) {
        lastRateMismatch = '';
        setStatus(`已将实际播放速度设置为 ${target}x`);
      } else {
        const message =
          `目标 ${target}x，播放器实际 ${actual}x；正在尝试校正`;
        lastRateMismatch = message;
        setStatus(message);
      }
    } else if (!ok) {
      const message =
        `目标 ${target}x，播放器实际 ${actual}x；平台可能正在覆盖倍速`;

      if (message !== lastRateMismatch) {
        lastRateMismatch = message;
        setStatus(message);
      }
    } else {
      lastRateMismatch = '';
    }

    refreshUI();
    return ok;
  }

  // ==============================
  // XGPlayer P2P 倍速兼容层
  // ==============================

  // 实测：xgplayer-p2p.min.js 的 LatencyController 会把 playbackRate
  // 动态改为 1～2x。仅当用户目标速度高于 2x 时，拦截该 P2P 文件的
  // 1～2x 写入；其他来源的写入、用户选择的 <=2x 速度均保持原行为。
  function installP2PRateGuard(video) {
    if (!video || p2pRateGuardStates.has(video)) return true;

    const nativeDescriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      'playbackRate'
    );
    const originalOwnDescriptor = Object.getOwnPropertyDescriptor(
      video,
      'playbackRate'
    );
    const baseDescriptor = originalOwnDescriptor &&
      typeof originalOwnDescriptor.get === 'function' &&
      typeof originalOwnDescriptor.set === 'function'
        ? originalOwnDescriptor
        : nativeDescriptor;

    if (
      !baseDescriptor ||
      typeof baseDescriptor.get !== 'function' ||
      typeof baseDescriptor.set !== 'function'
    ) {
      console.warn('[同济增强] 无法安装 P2P 倍速兼容层：找不到原生 playbackRate');
      return false;
    }

    const state = {
      blockedWrites: 0,
      lastRequested: null,
      installedAt: Date.now(),
      originalOwnDescriptor
    };

    try {
      Object.defineProperty(video, 'playbackRate', {
        configurable: true,
        enumerable: baseDescriptor.enumerable !== false,
        get() {
          return baseDescriptor.get.call(this);
        },
        set(value) {
          const requested = Number(value);
          const target = selectedRate;
          const stack = new Error().stack || '';
          const fromP2P = /xgplayer-p2p\.min\.js/i.test(stack);

          if (
            this === video &&
            fromP2P &&
            target > 2.001 &&
            Number.isFinite(requested) &&
            requested >= 0.99 &&
            requested <= 2.001
          ) {
            state.blockedWrites += 1;
            state.lastRequested = requested;

            const actual = baseDescriptor.get.call(this);
            if (Math.abs(actual - target) > 0.01) {
              baseDescriptor.set.call(this, target);
            }

            if (state.blockedWrites === 1 || state.blockedWrites % 50 === 0) {
              console.warn('[同济增强] P2P 倍速覆盖已拦截', {
                requested,
                targetRate: target,
                blockedWrites: state.blockedWrites
              });
            }
            return;
          }

          baseDescriptor.set.call(this, value);
        }
      });

      p2pRateGuardStates.set(video, state);
      console.info('[同济增强] P2P 倍速兼容层已安装', {
        targetRate: selectedRate
      });
      return true;
    } catch (error) {
      console.warn('[同济增强] P2P 倍速兼容层安装失败，将使用常规速度校正', error);
      return false;
    }
  }

  function removeP2PRateGuard(video) {
    if (!video) return;
    const state = p2pRateGuardStates.get(video);
    if (!state) return;

    try {
      if (state.originalOwnDescriptor) {
        Object.defineProperty(video, 'playbackRate', state.originalOwnDescriptor);
      } else {
        delete video.playbackRate;
      }
    } catch (error) {
      console.warn('[同济增强] 清理旧视频 P2P 兼容层失败', error);
    }

    p2pRateGuardStates.delete(video);
  }

  function getP2PGuardStats(video = currentVideo) {
    const state = video ? p2pRateGuardStates.get(video) : null;
    return state ? {
      blockedWrites: state.blockedWrites,
      lastRequested: state.lastRequested,
      installedAt: state.installedAt
    } : null;
  }

  function scheduleRateCorrection(video, delay = 120) {
    if (
      !video ||
      video !== currentVideo ||
      rateCorrectionTimer !== null
    ) return;

    rateCorrectionTimer = setTimeout(() => {
      rateCorrectionTimer = null;

      if (
        video === currentVideo &&
        Math.abs(video.playbackRate - selectedRate) > 0.01
      ) {
        applyRate(video, false);
      }
    }, delay);
  }

  function setRate(rate) {
    if (!Number.isFinite(rate) || rate < 0.25 || rate > 16) return;

    selectedRate = rate;
    localStorage.setItem(RATE_KEY, String(rate));
    refreshRateButtons();

    if (currentVideo) {
      applyRate(currentVideo, true);

      [150, 400, 900, 1800].forEach(delay => {
        setTimeout(() => {
          if (currentVideo && currentVideo.isConnected) {
            applyRate(currentVideo, false);
          }
        }, delay);
      });
    } else {
      setStatus(`已选择 ${rate}x，等待播放器加载`);
    }

    refreshUI();
  }

  function setVolume(volume) {
    selectedVolume = Math.max(0, Math.min(1, volume));
    localStorage.setItem(VOLUME_KEY, String(selectedVolume));

    if (currentVideo) {
      currentVideo.volume = selectedVolume;
      currentVideo.muted = selectedVolume === 0;
    }

    refreshUI();
  }

  function applySettings(video) {
    if (!video) return;

    applyRate(video, false);

    try {
      video.volume = selectedVolume;
      video.muted = selectedVolume === 0;
    } catch (error) {
      console.warn('[同济增强] 设置音量失败', error);
    }

    refreshUI();
  }

  // ==============================
  // 跨页面自动播放标记
  // ==============================

  function armPendingAutoplay() {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return;

    try {
      const data = JSON.parse(raw);

      if (
        !data ||
        data.expiresAt < Date.now() ||
        data.rId !== new URL(location.href).searchParams.get('r_id')
      ) {
        sessionStorage.removeItem(PENDING_KEY);
        return;
      }

      autoStartNextOnLoad = true;
      autoStartAttempts = 0;
      setStatus('已进入目标下一集，等待视频加载');

    } catch (error) {
      sessionStorage.removeItem(PENDING_KEY);
    }
  }

  function isVisible(element) {
    if (!element || !element.isConnected) return false;

    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();

    return style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity) !== 0 &&
      rect.width > 0 &&
      rect.height > 0;
  }

  function findVisiblePlayButton(video) {
    const videoRect = video.getBoundingClientRect();

    const selector = [
      '.vjs-big-play-button',
      '.dplayer-play-icon',
      '.plyr__control[data-plyr="play"]',
      'button[aria-label*="播放"]',
      '[role="button"][aria-label*="播放"]',
      'button[title*="播放"]',
      '[role="button"][title*="播放"]',
      'button',
      '[role="button"]',
      'a',
      '[tabindex]',
      'div',
      'span'
    ].join(',');

    const candidates = [
      ...document.querySelectorAll(selector)
    ].filter(element => {
      if (host && host.contains(element)) return false;
      if (!isVisible(element)) return false;

      const label =
        `${element.getAttribute('aria-label') || ''} ${element.getAttribute('title') || ''}`;

      const text = (
        element.innerText ||
        element.textContent ||
        ''
      ).replace(/\s+/g, '').trim();

      const matches =
        /播放|play/i.test(label) ||
        ['播放', '开始播放'].includes(text) ||
        element.matches(
          '.vjs-big-play-button,.dplayer-play-icon,.plyr__control[data-plyr="play"]'
        );

      if (!matches) return false;

      const rect = element.getBoundingClientRect();

      return rect.right >= videoRect.left &&
        rect.left <= videoRect.right &&
        rect.bottom >= videoRect.top &&
        rect.top <= videoRect.bottom;
    });

    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });

    return candidates[0] || null;
  }

  function clickVisiblePlayButton(video) {
    const found = findVisiblePlayButton(video);
    if (!found) return false;

    const target =
      found.closest('button,[role="button"],a') || found;

    try {
      target.click();
      console.info('[同济增强] 已点击当前页面播放器的播放控件', target);
      return true;
    } catch (error) {
      console.warn('[同济增强] 点击播放控件失败', error);
      return false;
    }
  }

  function finishNextAutoplay(video) {
    if (!autoStartNextOnLoad || video !== currentVideo) return;

    autoStartNextOnLoad = false;
    firstAutoplayDone = true;
    clearTimer('firstAutoplay');
    sessionStorage.removeItem(PENDING_KEY);
    clearTimer('autostart');

    lastKnownPlaying = true;
    playbackIntent = true;
    resumeWanted = false;

    applySettings(video);
    setStatus('下一集已成功开始播放');

    console.info('[同济增强] 下一集自动播放成功');
  }

  function scheduleNextAutoplay(video, delay = 800) {
    if (
      !autoStartNextOnLoad ||
      video !== currentVideo ||
      autoStartTimer !== null
    ) return;

    autoStartTimer = setTimeout(() => {
      autoStartTimer = null;
      attemptNextAutoplay(video);
    }, delay);
  }

  function attemptNextAutoplay(video) {
    if (
      !autoStartNextOnLoad ||
      video !== currentVideo ||
      !video.isConnected
    ) return;

    if (!video.paused) {
      finishNextAutoplay(video);
      return;
    }

    autoStartAttempts++;

    if (autoStartAttempts > 15) {
      autoStartNextOnLoad = false;
      sessionStorage.removeItem(PENDING_KEY);

      setStatus(
        '浏览器或播放器拒绝自动播放，请点击「立即播放当前视频」'
      );
      return;
    }

    if (video.readyState < 2 || !video.currentSrc) {
      setStatus(`等待下一集视频数据加载 (${autoStartAttempts}/15)`);
      scheduleNextAutoplay(video, 1000);
      return;
    }

    try {
      video.muted = true;
      video.volume = 0;

      const result = video.play();

      if (result && typeof result.then === 'function') {
        result.then(() => {
          if (!video.paused) finishNextAutoplay(video);
        }).catch(error => {
          console.warn('[同济增强] video.play() 被拒绝', error);

          const clicked = clickVisiblePlayButton(video);

          setStatus(clicked
            ? `已尝试点击新页面播放控件 (${autoStartAttempts}/15)`
            : `等待新页面播放控件出现 (${autoStartAttempts}/15)`);

          scheduleNextAutoplay(video, 1200);
        });
      } else {
        scheduleNextAutoplay(video, 1200);
      }

    } catch (error) {
      console.warn('[同济增强] 自动播放异常', error);
      clickVisiblePlayButton(video);
      scheduleNextAutoplay(video, 1200);
    }
  }

  // ==============================
  // 首次进入课程自动播放
  // ==============================

  function scheduleFirstAutoplay(video, delay = 500) {
    if (
      !autoStartFirst ||
      autoStartNextOnLoad ||
      firstAutoplayDone ||
      firstAutoplayInFlight ||
      firstAutoplayTimer !== null ||
      !video ||
      video !== currentVideo
    ) return;

    firstAutoplayTimer = setTimeout(() => {
      firstAutoplayTimer = null;
      attemptFirstAutoplay(video);
    }, delay);
  }

  async function attemptFirstAutoplay(video) {
    if (
      !autoStartFirst ||
      autoStartNextOnLoad ||
      firstAutoplayDone ||
      firstAutoplayInFlight ||
      !video ||
      video !== currentVideo ||
      !video.isConnected ||
      video.ended
    ) return;

    if (!video.paused) {
      firstAutoplayDone = true;
      playbackIntent = true;
      lastKnownPlaying = true;
      return;
    }

    if (!video.currentSrc || video.readyState < 2) {
      firstAutoplayAttempts += 1;
      if (firstAutoplayAttempts <= 30) {
        setStatus(`等待首集媒体加载（${firstAutoplayAttempts}/30）`);
        scheduleFirstAutoplay(video, 1000);
      } else {
        firstAutoplayDone = true;
        setStatus('首集媒体加载超时，请检查网络或手动播放');
      }
      return;
    }

    firstAutoplayInFlight = true;
    firstAutoplayAttempts += 1;
    const desiredVolume = selectedVolume;
    let mutedFallback = false;

    try {
      video.volume = desiredVolume;
      video.muted = desiredVolume === 0;
      applyRate(video, false);

      try {
        const result = video.play();
        if (result && typeof result.then === 'function') await result;
      } catch (error) {
        if (error?.name !== 'NotAllowedError' || desiredVolume <= 0) {
          throw error;
        }

        // 浏览器拒绝有声自动播放时，退回静音启动。
        video.muted = true;
        video.volume = desiredVolume;
        const mutedResult = video.play();
        if (mutedResult && typeof mutedResult.then === 'function') {
          await mutedResult;
        }
        mutedFallback = true;
      }

      if (video.paused || video.ended) {
        throw new Error('play() 已返回，但视频没有进入播放状态');
      }

      firstAutoplayDone = true;
      playbackIntent = true;
      lastKnownPlaying = true;
      resumeWanted = false;
      applyRate(video, false);

      setStatus(mutedFallback
        ? '首集已静音自动播放；如需声音，请调整音量滑块'
        : `首集已自动播放，目标速度 ${selectedRate}x`);

      console.info('[同济增强] 首集自动播放成功', {
        targetRate: selectedRate,
        actualRate: video.playbackRate,
        muted: video.muted
      });
      refreshUI();
    } catch (error) {
      const retryable = error?.name === 'AbortError' ||
        error?.name === 'NotSupportedError';

      console.warn('[同济增强] 首集自动播放失败', {
        name: error?.name,
        message: error?.message
      });

      if (retryable && firstAutoplayAttempts < 4 && video === currentVideo) {
        setStatus('首集启动遇到媒体状态变化，稍后重试');
        // 等 finally 将 firstAutoplayInFlight 复位后，再安排下一次尝试。
        setTimeout(() => {
          if (video === currentVideo && !firstAutoplayDone) {
            scheduleFirstAutoplay(video, 1000);
          }
        }, 0);
      } else {
        firstAutoplayDone = true;
        setStatus(
          `首集自动播放未能启动：${error?.name || error?.message || '未知错误'}；请手动点击播放`
        );
      }
    } finally {
      firstAutoplayInFlight = false;
      refreshUI();
    }
  }

  function manualPlay(video) {
    if (!video || video !== currentVideo) return;

    try {
      video.muted = true;
      video.volume = 0;

      const result = video.play();

      if (result && typeof result.then === 'function') {
        result.then(() => {
          firstAutoplayDone = true;
          clearTimer('firstAutoplay');
          playbackIntent = true;
          lastKnownPlaying = true;
          applySettings(video);
          setStatus('视频已开始播放');
        }).catch(() => {
          const clicked = clickVisiblePlayButton(video);

          setStatus(clicked
            ? '已触发当前播放器播放控件'
            : '请直接点击视频区域的播放按钮');
        });
      } else {
        firstAutoplayDone = true;
        clearTimer('firstAutoplay');
        playbackIntent = true;
        lastKnownPlaying = true;
        applySettings(video);
      }

    } catch (error) {
      const clicked = clickVisiblePlayButton(video);

      setStatus(clicked
        ? '已触发当前播放器播放控件'
        : '播放请求失败，请手动点击视频');
    }
  }

  // ==============================
  // 后台播放与自动恢复（2.4.0）
  // ==============================

  // hidden：切换标签页/最小化；hasFocus：窗口失焦/被其他窗口覆盖。
  // 纯粹被遮挡但窗口仍保持焦点时，浏览器没有可靠的网页 API 可检测。
  function isPageInactive() {
    return document.hidden ||
      document.visibilityState === 'hidden' ||
      (typeof document.hasFocus === 'function' && !document.hasFocus());
  }

  function stopBackgroundRetry() {
    if (backgroundRetryTimer !== null) {
      clearInterval(backgroundRetryTimer);
      backgroundRetryTimer = null;
    }
    backgroundRetryCount = 0;
  }

  function attemptResume(video, reason = 'unknown') {
    if (
      !video ||
      video !== currentVideo ||
      !video.isConnected ||
      video.ended ||
      !autoResume ||
      !playbackIntent ||
      !video.paused ||
      resumeInFlight
    ) return;

    resumeInFlight = true;

    try {
      const result = video.play();

      if (result && typeof result.then === 'function') {
        result.then(() => {
          resumeInFlight = false;
          if (video !== currentVideo || video.ended || video.paused) return;

          playbackIntent = true;
          lastKnownPlaying = true;
          resumeWanted = false;
          stopBackgroundRetry();

          setStatus(
            isPageInactive()
              ? '后台暂停已恢复，正在继续播放'
              : '播放已恢复'
          );

          console.info('[同济增强] 后台恢复成功', {
            reason,
            currentTime: video.currentTime
          });
          refreshUI();
        }).catch(error => {
          resumeInFlight = false;
          if (video !== currentVideo || video.ended) return;

          console.warn(
            '[同济增强] 后台自动恢复被拒绝',
            reason,
            error?.name,
            error?.message
          );

          setStatus(
            `自动恢复受限：${error?.name || '播放请求被拒绝'}；将继续重试`
          );

          if (isPageInactive()) startBackgroundRetry(video);
        });
      } else {
        resumeInFlight = false;
      }

      if (!video.paused) {
        playbackIntent = true;
        lastKnownPlaying = true;
        resumeWanted = false;
        stopBackgroundRetry();
      }
    } catch (error) {
      resumeInFlight = false;
      console.warn('[同济增强] 后台恢复异常', reason, error);
      setStatus(`自动恢复异常：${error?.message || '未知错误'}`);
      if (isPageInactive()) startBackgroundRetry(video);
    }
  }

  // 只在检测到后台暂停后重试。浏览器可能会对后台定时器降频，
  // 因此这是尽力恢复，不代表可以突破 Chrome 的页面冻结。
  function startBackgroundRetry(video) {
    if (
      backgroundRetryTimer !== null ||
      !autoResume ||
      !playbackIntent
    ) return;

    backgroundRetryTimer = setInterval(() => {
      if (
        video !== currentVideo ||
        !video.isConnected ||
        video.ended ||
        !autoResume ||
        !playbackIntent
      ) {
        stopBackgroundRetry();
        return;
      }

      if (!isPageInactive()) {
        stopBackgroundRetry();
        if (resumeWanted && video.paused) scheduleResume(video, 200);
        return;
      }

      if (!video.paused) return;

      backgroundRetryCount += 1;

      if (backgroundRetryCount === 1 || backgroundRetryCount % 5 === 0) {
        setStatus(`检测到后台暂停，正在尝试恢复（${backgroundRetryCount}）`);
      }

      attemptResume(video, 'background-retry');
    }, 2000);
  }

  function scheduleResume(video, delay = 300) {
    if (
      resumeTimer !== null ||
      !autoResume ||
      !resumeWanted ||
      !playbackIntent
    ) return;

    resumeTimer = setTimeout(() => {
      resumeTimer = null;

      if (
        video !== currentVideo ||
        !video.isConnected ||
        video.ended ||
        !autoResume ||
        !playbackIntent ||
        !video.paused
      ) return;

      attemptResume(video, 'scheduled-resume');

      if (isPageInactive() && video.paused) {
        startBackgroundRetry(video);
      }
    }, delay);
  }

  function updateBackgroundState(reason) {
    const video = currentVideo;
    if (!video || !video.isConnected || video.ended) return;

    if (!autoResume) return;

    if (isPageInactive()) {
      // 进入后台前仍在播放，记录用户原本的播放意图。
      if (!video.paused && !video.ended) {
        playbackIntent = true;
        lastKnownPlaying = true;
        resumeWanted = true;
      }

      if (playbackIntent && !video.ended) {
        resumeWanted = true;

        if (video.paused) {
          setStatus(`后台检测到暂停（${reason}），正在恢复`);
          scheduleResume(video, 250);
          startBackgroundRetry(video);
        }
      }
    } else {
      if (video.paused && playbackIntent && resumeWanted) {
        scheduleResume(video, 200);
      } else if (!video.paused) {
        resumeWanted = false;
        stopBackgroundRetry();
      }
    }
  }

  function handleVisibility() {
    updateBackgroundState(
      document.hidden ? '页面隐藏' : '页面重新可见'
    );
  }

  function handleWindowBlur() {
    updateBackgroundState('窗口失去焦点');
  }

  function handleWindowFocus() {
    // 等待浏览器更新 hasFocus 状态后再判断。
    setTimeout(() => {
      updateBackgroundState('窗口重新获得焦点');
    }, 100);
  }

  function handlePageResume() {
    console.info('[同济增强] 页面从冻结/缓存状态恢复');
    // 冻结期间未完成的 play() Promise 可能无法及时回调，
    // 页面恢复后允许重新发起一次恢复请求。
    resumeInFlight = false;
    setTimeout(() => {
      updateBackgroundState('页面生命周期恢复');
    }, 100);
  }

  // ==============================
  // 定位当前集和下一集
  // ==============================

  function getLessonTitle() {
    const active = document.querySelector('.vlist .vitem.active');

    const activeText =
      active?.querySelector('.vt')?.textContent ||
      active?.textContent ||
      '';

    if (activeText.trim()) return activeText.trim();

    const match = document.body.innerText.match(
      /正在播放\s*[：:]\s*([^\r\n]+)/
    );

    return match ? match[1].trim() : '';
  }

  function getRidFromAnchor(anchor) {
    try {
      return new URL(anchor.href).searchParams.get('r_id');
    } catch (_) {
      return null;
    }
  }

  function findNextLesson() {
    const list = document.querySelector('.vlist');
    if (!list) {
      setStatus('找不到播放列表');
      return null;
    }

    const pageUrl = new URL(location.href);
    const currentId = pageUrl.searchParams.get('r_id');
    const currentVideoId = pageUrl.searchParams.get('v_id');

    const links = [...list.querySelectorAll('a[href*="r_id="]')].filter(anchor => {
      try {
        const url = new URL(anchor.href);
        const linkVideoId = url.searchParams.get('v_id');
        return !currentVideoId || !linkVideoId || linkVideoId === currentVideoId;
      } catch (_) {
        return false;
      }
    });

    if (!links.length) {
      setStatus('播放列表中没有找到有效分集链接');
      return null;
    }

    const linkTitle = anchor => normalizeText(
      anchor.querySelector('.vt')?.textContent ||
      anchor.querySelector('.info')?.textContent ||
      anchor.innerText ||
      anchor.textContent ||
      ''
    );

    const uniqueTitleIndex = rawTitle => {
      const title = normalizeText(rawTitle);
      if (!title) return -1;

      const matches = [];
      links.forEach((anchor, index) => {
        const candidate = linkTitle(anchor);
        if (
          candidate &&
          (candidate === title || candidate.includes(title) || title.includes(candidate))
        ) {
          matches.push(index);
        }
      });
      return matches.length === 1 ? matches[0] : -1;
    };

    let index = -1;
    let matchMethod = '';

    // 方式一：URL 中的 r_id 精确匹配。
    if (currentId) {
      index = links.findIndex(anchor => getRidFromAnchor(anchor) === currentId);
      if (index >= 0) matchMethod = 'URL r_id';
    }

    // 方式二：播放列表当前 active 项。部分页面 active 项不是链接本身，
    // 因此既尝试从祖先/子元素找链接，也尝试按标题匹配。
    if (index < 0) {
      const active = list.querySelector('.vitem.active');
      if (active) {
        const activeAnchor = active.matches('a[href*="r_id="]')
          ? active
          : active.closest('a[href*="r_id="]') ||
            active.querySelector('a[href*="r_id="]');

        if (activeAnchor) {
          index = links.indexOf(activeAnchor);
          if (index >= 0) matchMethod = 'active 链接';
        }

        if (index < 0) {
          const activeTitle =
            active.querySelector('.vt')?.textContent ||
            active.querySelector('.info')?.textContent ||
            active.textContent || '';
          index = uniqueTitleIndex(activeTitle);
          if (index >= 0) matchMethod = 'active 标题';
        }
      }
    }

    // 方式三：页面播放器旁的“正在播放：（上）”标签。
    if (index < 0) {
      const pageText = document.body.innerText || '';
      const playingMatch = pageText.match(/正在播放\s*[：:]\s*([^\r\n]+)/);
      const playingTitle = playingMatch?.[1] || '';
      index = uniqueTitleIndex(playingTitle);
      if (index >= 0) matchMethod = '正在播放标题';
    }

    if (index < 0) {
      console.error('[同济增强] 当前集识别失败', {
        currentId,
        currentVideoId,
        activeText: list.querySelector('.vitem.active')?.textContent || null,
        playingText: (document.body.innerText || '').match(
          /正在播放\s*[：:]\s*([^\r\n]+)/
        )?.[1] || null,
        playlist: links.map(anchor => ({
          title: linkTitle(anchor),
          rId: getRidFromAnchor(anchor),
          href: anchor.href
        }))
      });
      setStatus(`无法定位当前集：${currentId || 'URL 无 r_id，标题匹配失败'}`);
      return null;
    }

    const currentAnchor = links[index];
    const next = links[index + 1];

    console.info('[同济增强] 当前集识别成功', {
      matchMethod,
      currentIndex: index,
      currentTitle: linkTitle(currentAnchor),
      currentRid: getRidFromAnchor(currentAnchor),
      nextTitle: next ? linkTitle(next) : null,
      nextRid: next ? getRidFromAnchor(next) : null
    });

    if (!next) {
      setStatus('已经是最后一集');
      return null;
    }

    setStatus(`已识别当前集，下一集：${linkTitle(next)}`);
    return next;
  }

  // ==============================
  // 修复：关闭视频结束弹窗
  // ==============================

  function dismissEndNotice() {
    const endText = '当前视频播放完毕';

    const buttonSelector =
      'button,a,[role="button"],input[type="button"],input[type="submit"],.layui-layer-btn0';

    const buttons = [
      ...document.querySelectorAll(buttonSelector)
    ];

    for (const button of buttons) {
      if (!isVisible(button)) continue;

      const label = normalizeText(
        button.innerText ||
        button.value ||
        button.textContent ||
        ''
      );

      if (label !== '确定') continue;

      let ancestor = button;

      for (
        let depth = 0;
        ancestor && depth < 10;
        depth++, ancestor = ancestor.parentElement
      ) {
        if (
          normalizeText(ancestor.innerText || ancestor.textContent)
            .includes(normalizeText(endText))
        ) {
          button.click();

          console.info(
            '[同济增强] 已点击视频结束弹窗的确定按钮',
            button
          );

          return true;
        }
      }
    }

    // 兼容常见弹窗框架。
    const dialogSelector =
      '.layui-layer,[role="dialog"],.modal,.swal2-popup,.el-message-box,.ant-modal,.ui-dialog';

    for (const dialog of document.querySelectorAll(dialogSelector)) {
      if (
        !isVisible(dialog) ||
        !normalizeText(dialog.innerText || dialog.textContent)
          .includes(normalizeText(endText))
      ) continue;

      const confirm = [
        ...dialog.querySelectorAll(buttonSelector)
      ].find(button =>
        isVisible(button) &&
        normalizeText(
          button.innerText ||
          button.value ||
          button.textContent
        ) === '确定'
      );

      if (confirm) {
        confirm.click();

        console.info('[同济增强] 已通过弹窗容器关闭结束提示');
        return true;
      }
    }

    return false;
  }

  // ==============================
  // 导航下一集
  // ==============================

  function navigateNext() {
    if (!autoNext) {
      setStatus('自动下一集已关闭');
      return;
    }

    const next = findNextLesson();
    if (!next) return;

    try {
      const url = new URL(next.href);
      const thisUrl = new URL(location.href);

      const nextId = url.searchParams.get('r_id');
      const thisId = thisUrl.searchParams.get('r_id');

      const nextVideoId = url.searchParams.get('v_id');
      const thisVideoId = thisUrl.searchParams.get('v_id');

      if (
        url.origin !== location.origin ||
        !url.pathname.startsWith('/jjfz/play')
      ) {
        setStatus('下一集链接校验失败，已取消跳转');
        return;
      }

      if (!nextId || nextId === thisId) {
        setStatus('下一集 ID 无效，已取消跳转');
        return;
      }

      if (thisVideoId && nextVideoId !== thisVideoId) {
        setStatus('课程 ID 不一致，已取消跳转');
        return;
      }

      const title = (
        next.innerText ||
        next.textContent ||
        '下一集'
      ).trim();

      // 新页面只在 r_id 匹配时才会启动自动播放。
      sessionStorage.setItem(
        PENDING_KEY,
        JSON.stringify({
          rId: nextId,
          expiresAt: Date.now() + 120000
        })
      );

      setStatus(`已定位下一集：${title}，正在切换页面……`);

      console.info('[同济增强] 导航到下一集', {
        from: thisId,
        to: nextId,
        title,
        url: url.href
      });

      // 直接导航，不点击当前视频的重播按钮。
      location.assign(url.href);

    } catch (error) {
      console.error('[同济增强] 下一集导航失败', error);
      setStatus('下一集导航异常，请检查控制台');
    }
  }

  // ==============================
  // 视频结束事件
  // ==============================

  function handleVideoEnded(video) {
    if (handledEndVideo === video) return;

    handledEndVideo = video;

    lastKnownPlaying = false;
    playbackIntent = false;
    resumeWanted = false;
    stopBackgroundRetry();
    resumeInFlight = false;

    clearTimer('resume');
    clearTimer('navigation');

    if (!autoNext) {
        setStatus('本集播放结束，自动下一集已关闭');
        return;
    }

    setStatus('视频结束，正在定位下一集……');

    navigationTimer = setTimeout(() => {
        navigationTimer = null;

        if (video !== currentVideo || !autoNext) return;

        if (!video.ended) {
            setStatus('视频尚未确认结束，取消跳转');
            return;
        }

        console.info('[同济增强] 视频结束，准备直接跳转');

        // 重要：不再调用 dismissEndNotice()
        // 不再点击网站的确定按钮。
        // 直接执行下一集导航。

        navigateNext();

    }, 250);
}

  // ==============================
  // 绑定视频
  // ==============================

  function bindVideo(video) {
    if (
      !(video instanceof HTMLVideoElement) ||
      video === currentVideo
    ) return;

    // 切换 video 元素时，清理旧播放器的后台任务和属性兼容层。
    if (currentVideo && currentVideo !== video) {
      removeP2PRateGuard(currentVideo);
    }
    stopBackgroundRetry();
    clearTimer('resume');
    clearTimer('firstAutoplay');
    resumeInFlight = false;
    firstAutoplayInFlight = false;

    currentVideo = video;
    installP2PRateGuard(video);

    lastKnownPlaying = !video.paused && !video.ended;
    playbackIntent = !video.paused && !video.ended;
    resumeWanted = false;
    handledEndVideo = null;

    clearTimer('autostart');
    clearTimer('rate');

    applySettings(video);

    video.addEventListener('play', () => {
      firstAutoplayDone = true;
      clearTimer('firstAutoplay');
      playbackIntent = true;
      lastKnownPlaying = true;
      applyRate(video, false);
      refreshUI();
    });

    video.addEventListener('playing', () => {
      playbackIntent = true;
      lastKnownPlaying = true;
      applyRate(video, false);

      if (autoStartNextOnLoad) {
        finishNextAutoplay(video);
      }

      resumeWanted = false;
      clearTimer('resume');
      stopBackgroundRetry();

      refreshUI();
    });

    video.addEventListener('pause', () => {
      // pause 事件有时先于 blur/visibilitychange 到达；
      // 延迟少量时间再判断，避免把后台暂停误判为用户主动暂停。
      setTimeout(() => {
        if (video !== currentVideo || video.ended) return;

        if (!autoResume) {
          playbackIntent = false;
          lastKnownPlaying = false;
          resumeWanted = false;
          stopBackgroundRetry();
          refreshUI();
          return;
        }

        if (playbackIntent && isPageInactive()) {
          resumeWanted = true;
          setStatus('检测到后台暂停，正在尝试恢复播放');
          scheduleResume(video, 180);
          startBackgroundRetry(video);
        } else {
          // 页面仍处于活动状态时，暂停视为用户主动操作。
          playbackIntent = false;
          lastKnownPlaying = false;
          resumeWanted = false;
          stopBackgroundRetry();
          clearTimer('resume');
        }

        refreshUI();
      }, 180);

      refreshUI();
    });

    video.addEventListener('ended', () => {
      handleVideoEnded(video);
    });

    video.addEventListener('loadedmetadata', () => {
      applySettings(video);
      scheduleNextAutoplay(video, 300);
      scheduleFirstAutoplay(video, 350);
    });

    video.addEventListener('loadeddata', () => {
      scheduleNextAutoplay(video, 300);
      scheduleFirstAutoplay(video, 250);
    });

    video.addEventListener('canplay', () => {
      applyRate(video, false);
      scheduleNextAutoplay(video, 250);
      scheduleFirstAutoplay(video, 250);
    });

    video.addEventListener('ratechange', () => {
      refreshUI();

      if (
        !applyingRate &&
        Math.abs(video.playbackRate - selectedRate) > 0.01
      ) {
        scheduleRateCorrection(video, 150);
      }
    });

    video.addEventListener('timeupdate', refreshUI);
    video.addEventListener('volumechange', refreshUI);

    // 平台可能在播放器初始化后重新设置默认速度。
    [100, 400, 1000, 2000].forEach(delay => {
      setTimeout(() => {
        if (video === currentVideo && video.isConnected) {
          applyRate(video, false);
        }
      }, delay);
    });

    if (autoStartNextOnLoad) {
      setStatus('下一集播放器已发现，正在尝试自动播放……');
      scheduleNextAutoplay(video, 500);
    } else if (!video.paused && !video.ended) {
      firstAutoplayDone = true;
    } else if (autoStartFirst && !firstAutoplayDone) {
      firstAutoplayAttempts = 0;
      setStatus('已发现首集视频，等待自动播放……');
      scheduleFirstAutoplay(video, video.readyState >= 2 ? 500 : 900);
    }

    if (video.ended) {
      handleVideoEnded(video);
    }

    refreshUI();

    console.info(
      `[同济播放器增强 Pro] v${VERSION} 已接管视频`,
      video.currentSrc
    );
  }

  // ==============================
  // UI 状态
  // ==============================

  function refreshUI() {
    if (!ui) return;

    ui.volume.value = String(
      Math.round(selectedVolume * 100)
    );

    ui.volumeText.textContent =
      `${Math.round(selectedVolume * 100)}%`;

    ui.status.textContent = statusMessage;

    if (!currentVideo || !currentVideo.isConnected) {
      ui.playerState.textContent = '等待播放器';
      ui.time.textContent = '--:-- / --:--';
      ui.bar.style.width = '0%';
      return;
    }

    const video = currentVideo;
    const actualRate = Number(video.playbackRate);

    const mismatch =
      Math.abs(actualRate - selectedRate) > 0.01;

    const state = video.ended
      ? '已结束'
      : video.paused
        ? '已暂停'
        : '播放中';

    ui.playerState.textContent = mismatch
      ? `${state} · 实际 ${actualRate}x / 目标 ${selectedRate}x`
      : `${state} · ${actualRate}x`;

    ui.time.textContent =
      `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;

    const percent =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(
            100,
            Math.max(0, video.currentTime / video.duration * 100)
          )
        : 0;

    ui.bar.style.width = `${percent}%`;
  }

  // ==============================
  // 初始化
  // ==============================

  function scan() {
    const video = document.querySelector('video');
    if (video) bindVideo(video);
  }

  function init() {
    createPanel();
    armPendingAutoplay();
    scan();

    const observer = new MutationObserver(scan);

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true
    });

    document.addEventListener(
      'visibilitychange',
      handleVisibility
    );

    // 窗口失焦/重新获得焦点：覆盖最小化、切换应用等情况。
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);

    // Chromium Page Lifecycle：冻结期间脚本无法运行，
    // 但页面恢复后可以重新检查播放状态。
    document.addEventListener('freeze', () => {
      console.warn('[同济增强] 浏览器冻结了页面；冻结期间脚本无法执行');
    });

    document.addEventListener('resume', handlePageResume);
    window.addEventListener('pageshow', handlePageResume);
    window.addEventListener('pagehide', stopBackgroundRetry);

    setInterval(() => {
      refreshUI();

      // 检查平台是否静默覆盖了 playbackRate。
      if (
        currentVideo &&
        currentVideo.isConnected &&
        Math.abs(currentVideo.playbackRate - selectedRate) > 0.01
      ) {
        scheduleRateCorrection(currentVideo, 100);
      }
    }, 1000);

    window.__tjPlayerEnhancerDiagnostics = {
      get targetRate() { return selectedRate; },
      get actualRate() { return currentVideo ? currentVideo.playbackRate : null; },
      get p2pGuard() { return getP2PGuardStats(); },
      get autoStartFirst() { return autoStartFirst; },
      get autoNext() { return autoNext; }
    };

    console.info(`[同济播放器增强 Pro] v${VERSION} 已启动`);
  }

  init();
})();
