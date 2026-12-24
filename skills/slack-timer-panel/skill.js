/* ============================================================
   摸鱼倒计时面板 · KCS-SLACK-TIMER
   KuroCat Skills API v3.1 · 纯本地离线 · MIT
   ------------------------------------------------------------
   能力：时段自动切换的大数字倒计时 / 午休不计薪的实时工资
        / 键鼠汇总数字的摸鱼指数 / 本地战绩册 / PNG 海报
        / 贴猫 Dock 进度条与头顶气泡
   隐私：只读汇总次数，不接触任何按键内容，零网络请求
   ============================================================ */
(function () {
  'use strict';

  var DAY = 86400000;
  var MINUTE = 60000;

  var CFG_KEY = 'stp_cfg_v1';
  var HIST_KEY = 'stp_history_v1';
  var MAX_HISTORY = 60;
  var VERSION = '1.0.0';

  var DEFAULTS = {
    start: '09:00',
    lunch: true,
    lunchStart: '12:00',
    lunchEnd: '13:00',
    end: '18:00',
    salary: 300
  };

  var WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  var QUOTES = [
    '摸鱼不是偷懒，是把命留给自己。',
    '工资照发，猫在身旁，这就是理想工位。',
    '键盘可以安静，KPI 会自己长大。',
    '今天的鱼，摸得很有性价比。',
    '认真工作八小时，摸鱼也是八小时的一部分。',
    '慢一点，猫都比你着急下班。'
  ];

  var state = {
    cfg: copy(DEFAULTS),
    history: [],
    keys: 0,
    clicks: 0,
    statsReady: false,
    petMeta: null,
    avatarSrc: null,
    dayKey: '',
    lastPhase: null,
    holdScore: null,
    lastDockSig: '',
    lastDockAt: 0,
    openDrawer: null,
    posterBusy: false,
    toastTimer: 0,
    clearArmed: false,
    clearTimer: 0,
    tickTimer: 0,
    snap: null
  };

  /* ---------------- 基础工具 ---------------- */

  function copy(obj) {
    var out = {};
    for (var k in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
    }
    return out;
  }

  function $(id) {
    return document.getElementById(id);
  }

  function host() {
    return window.KuroSkill || null;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function num(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : fallback;
  }

  function pad2(n) {
    n = Math.floor(n);
    return n < 10 ? '0' + n : String(n);
  }

  function hhmmToMin(text) {
    if (typeof text !== 'string') return null;
    var m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
    if (!m) return null;
    var h = Number(m[1]);
    var mi = Number(m[2]);
    if (!isFinite(h) || !isFinite(mi) || h < 0 || h > 23 || mi < 0 || mi > 59) return null;
    return h * 60 + mi;
  }

  function minToHHMM(min) {
    min = ((Math.round(min) % 1440) + 1440) % 1440;
    return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60);
  }

  function startOfDay(ms) {
    var d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function todayIso(ms) {
    var d = new Date(ms == null ? Date.now() : ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function dateLabel(ms) {
    var d = new Date(ms == null ? Date.now() : ms);
    return d.getMonth() + 1 + '月' + d.getDate() + '日 · ' + WEEK_CN[d.getDay()];
  }

  function shortDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return iso || '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number(m[2]) + '/' + Number(m[3]) + ' ' + WEEK_CN[d.getDay()];
  }

  function fmtClock(ms) {
    var total = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return pad2(h) + ':' + pad2(m) + ':' + pad2(s);
  }

  function fmtMoney(v) {
    var n = Math.round((num(v, 0) + Number.EPSILON) * 100) / 100;
    var parts = n.toFixed(2).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return '¥' + parts.join('.');
  }

  function moneyNumber(v) {
    var n = Math.round((num(v, 0) + Number.EPSILON) * 100) / 100;
    return n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function fmtInt(v) {
    return String(Math.round(num(v, 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function fmtHM(secs) {
    var total = Math.max(0, Math.round(num(secs, 0) / 60));
    var h = Math.floor(total / 60);
    var m = total % 60;
    if (h <= 0) return m + ' 分';
    if (m === 0) return h + ' 小时';
    return h + ' 小时 ' + m + ' 分';
  }

  function fmtHMShort(secs) {
    var total = Math.max(0, Math.round(num(secs, 0) / 60));
    var h = Math.floor(total / 60);
    var m = total % 60;
    return h > 0 ? h + 'h' + (m ? m + 'm' : '') : m + 'm';
  }

  /* ---------------- 时间几何 ---------------- */

  function geo(cfg) {
    var sm = hhmmToMin(cfg.start);
    var em = hhmmToMin(cfg.end);
    if (sm === null) sm = 540;
    if (em === null) em = 1080;
    var len = (em - sm + 1440) % 1440;
    if (len === 0) len = 1440;
    var ls = null;
    var le = null;
    var lunchMins = 0;
    if (cfg.lunch) {
      var lsm = hhmmToMin(cfg.lunchStart);
      var lem = hhmmToMin(cfg.lunchEnd);
      if (lsm !== null && lem !== null) {
        ls = (lsm - sm + 1440) % 1440;
        le = (lem - sm + 1440) % 1440;
        if (le <= ls) le += 1440;
        lunchMins = Math.max(0, Math.min(le, len) - ls);
      }
    }
    return { sm: sm, len: len, ls: ls, le: le, lunchMins: lunchMins, overnight: sm + len > 1440 };
  }

  function anchorsFor(now, cfg, g) {
    g = g || geo(cfg);
    var base = startOfDay(now);
    var s = base + g.sm * MINUTE;
    var e = s + g.len * MINUTE;
    if (g.overnight && now < e && now < s) {
      s -= DAY;
      e -= DAY;
    }
    var ls = g.ls === null ? null : s + g.ls * MINUTE;
    var le = g.le === null ? null : s + g.le * MINUTE;
    return { s: s, e: e, ls: ls, le: le };
  }

  function workedAt(a, now) {
    var t = Math.min(now, a.e);
    if (t <= a.s) return 0;
    var worked = (t - a.s) / 1000;
    if (a.ls !== null && a.le !== null) {
      var overlapMs = Math.max(0, Math.min(t, a.le) - a.ls);
      worked -= Math.min(overlapMs, a.le - a.ls) / 1000;
    }
    return Math.max(0, worked);
  }

  function phaseOf(now, a) {
    if (now < a.s) return { key: 'before', start: a.s, end: a.s, target: a.s };
    if (a.ls !== null && now < a.ls) return { key: 'morning', start: a.s, end: a.ls, target: a.ls };
    if (a.ls !== null && now < a.le) return { key: 'lunch', start: a.ls, end: a.le, target: a.le };
    if (now < a.e) return { key: a.ls !== null ? 'afternoon' : 'work', start: a.le !== null ? a.le : a.s, end: a.e, target: a.e };
    return { key: 'after', start: a.e, end: a.e, target: a.e };
  }

  /* ---------------- 摸鱼指数 ---------------- */

  function scoreFor(workedSecs, totalWorkSecs, phaseKey) {
    if (!state.statsReady) return null;
    var keys = num(state.keys, 0);
    var clicks = num(state.clicks, 0);
    if (keys + clicks < 10) return null;
    var hours = (phaseKey === 'after' ? totalWorkSecs : workedSecs) / 60;
    if (hours < 10) return null;
    var kpm = keys / hours;
    var cpm = clicks / hours;
    var busy = clamp((kpm / 34) * 0.72 + (cpm / 20) * 0.28, 0, 1);
    return Math.round((1 - busy) * 100);
  }

  function tierOf(score) {
    if (score === null) return { label: '计分中', color: '#8aa2b8' };
    if (score >= 85) return { label: '理直气壮', color: '#3aa383' };
    if (score >= 70) return { label: '稳中带摸', color: '#3f8ee8' };
    if (score >= 50) return { label: '半忙半摸', color: '#4f9fd4' };
    if (score >= 30) return { label: '略有忙碌', color: '#e0a03c' };
    return { label: '今日真干活', color: '#d97a6c' };
  }

  function quoteOf(score, phaseKey) {
    if (phaseKey === 'before') return '还没开工，猫先替你占好工位。';
    if (phaseKey === 'lunch') return '午休暂停计分，饭要慢慢吃。';
    if (score === null) return '开工不满 10 分钟或还没有键鼠数据，猫正在热身。';
    if (score >= 85) return '键盘基本没响，这一整天猫都替你打卡了。';
    if (score >= 70) return '活儿不慌不忙，鱼也摸得心安理得。';
    if (score >= 50) return '一半在敲键盘，一半在敲算盘。';
    if (score >= 30) return '键盘有点热，摸鱼得挑空档。';
    return '这手速，猫都追不上。';
  }

  /* ---------------- 核心计算 ---------------- */

  function compute(now) {
    now = now == null ? Date.now() : now;
    var cfg = state.cfg;
    var g = geo(cfg);
    var a = anchorsFor(now, cfg, g);
    var totalWorkSecs = Math.max(60, (g.len - g.lunchMins) * 60);
    var workedSecs = Math.min(totalWorkSecs, workedAt(a, now));
    var perSec = num(cfg.salary, 0) / totalWorkSecs;
    var earned = Math.min(num(cfg.salary, 0), Math.round(perSec * workedSecs * 100) / 100);
    var pct = clamp(workedSecs / totalWorkSecs, 0, 1);
    var ph = phaseOf(now, a);

    var phaseProgress = 0;
    if (ph.key === 'after') phaseProgress = 1;
    else if (ph.key !== 'before' && ph.end > ph.start) phaseProgress = clamp((now - ph.start) / (ph.end - ph.start), 0, 1);

    var score = scoreFor(workedSecs, totalWorkSecs, ph.key);
    if (ph.key === 'lunch') {
      if (state.holdScore !== null) score = state.holdScore;
      else state.holdScore = score;
    } else {
      state.holdScore = score;
    }

    var tier = tierOf(score);
    var slackSecs = score === null ? 0 : workedSecs * (score / 100);

    var remainMs = Math.max(0, ph.target - now);
    var overtimeMs = ph.key === 'after' ? Math.max(0, now - a.e) : 0;

    return {
      now: now,
      a: a,
      g: g,
      phaseKey: ph.key,
      phaseStart: ph.start,
      phaseEnd: ph.end,
      target: ph.target,
      phaseProgress: phaseProgress,
      remainMs: remainMs,
      overtimeMs: overtimeMs,
      workedSecs: workedSecs,
      totalWorkSecs: totalWorkSecs,
      perSec: perSec,
      earned: earned,
      pct: pct,
      score: score,
      tier: tier,
      quote: quoteOf(score, ph.key),
      slackSecs: slackSecs
    };
  }

  /* ---------------- 文案 ---------------- */

  function phaseMeta(snap) {
    var cfg = state.cfg;
    var start = minToHHMM(geo(cfg).sm);
    var lunchStart = cfg.lunch ? cfg.lunchStart : '';
    var lunchEnd = cfg.lunch ? cfg.lunchEnd : '';
    var end = minToHHMM((geo(cfg).sm + geo(cfg).len) % 1440);
    var remain = fmtClock(snap.remainMs);
    switch (snap.phaseKey) {
      case 'before':
        return {
          chip: '待开工',
          hint: '距离上班',
          sub: '今天 ' + start + ' 开工，猫先替你占好工位',
          unit: '后上班',
          badge: '待机'
        };
      case 'morning':
        return {
          chip: '上午场',
          hint: '距离午休',
          sub: lunchStart + ' 午休 · 先稳住，饭在等你',
          unit: '后午休',
          badge: '上午'
        };
      case 'lunch':
        return {
          chip: '午休中',
          hint: '距离下午开工',
          sub: lunchEnd + ' 回工位，饭要慢慢吃',
          unit: '后开工',
          badge: '午休'
        };
      case 'afternoon':
        return {
          chip: '下午场',
          hint: '距离下班',
          sub: end + ' 下班，猫陪你熬完这一段',
          unit: '后下班',
          badge: '下午'
        };
      case 'work':
        return {
          chip: '工作中',
          hint: '距离下班',
          sub: end + ' 下班，' + remain + ' 后自由',
          unit: '后下班',
          badge: '工作'
        };
      default:
        return {
          chip: '已下班',
          hint: snap.overtimeMs >= MINUTE ? '加班时长' : '今日收工',
          sub: '今天辛苦了，已赚 ' + fmtMoney(snap.earned),
          unit: '今天',
          badge: '收工'
        };
    }
  }

  /* ---------------- 渲染 ---------------- */

  function renderAll(now) {
    var snap = compute(now);
    state.snap = snap;
    var meta = phaseMeta(snap);

    document.body.dataset.phase = snap.phaseKey;

    var dateEl = $('today-label');
    if (dateEl) dateEl.textContent = dateLabel(snap.now);

    var nowClock = $('now-clock');
    if (nowClock) nowClock.textContent = clockText(snap.now);

    var chip = $('phase-chip-text');
    if (chip) chip.textContent = meta.chip;
    var hint = $('hero-hint');
    if (hint) hint.textContent = meta.hint;

    var cd = $('countdown');
    if (cd) {
      if (snap.phaseKey === 'after') {
        cd.textContent = snap.overtimeMs >= MINUTE ? '+' + fmtClock(snap.overtimeMs) : '00:00:00';
      } else {
        cd.textContent = fmtClock(snap.remainMs);
      }
    }

    var sub = $('countdown-sub');
    if (sub) sub.textContent = meta.sub;

    var phaseBar = $('phase-bar');
    if (phaseBar) phaseBar.style.width = (snap.phaseProgress * 100).toFixed(1) + '%';
    var phaseNow = $('phase-now');
    if (phaseNow) phaseNow.style.left = (snap.phaseProgress * 100).toFixed(1) + '%';
    var phaseLabel = $('phase-progress-label');
    if (phaseLabel) phaseLabel.textContent = '时段进度 ' + Math.round(snap.phaseProgress * 100) + '%';

    var earned = $('earned');
    if (earned) earned.textContent = fmtMoney(snap.earned);
    var hourly = $('hourly');
    if (hourly) hourly.textContent = fmtMoney(snap.perSec * 3600);
    var workProgress = $('work-progress');
    if (workProgress) workProgress.textContent = Math.round(snap.pct * 100) + '%';
    var moneyBar = $('money-bar');
    if (moneyBar) moneyBar.style.width = (snap.pct * 100).toFixed(1) + '%';

    var dayline = $('dayline-text');
    if (dayline) {
      var endText = minToHHMM((snap.g.sm + snap.g.len) % 1440);
      dayline.textContent =
        state.cfg.start + ' 上班 · ' +
        (state.cfg.lunch ? state.cfg.lunchStart + '-' + state.cfg.lunchEnd + ' 午休 · ' : '无午休 · ') +
        endText + ' 下班 · 日薪 ' + fmtMoney(state.cfg.salary);
    }

    renderScore(snap);
    renderStats(snap);
    renderTimeline(snap);
    maybeAnnounce(snap);
    maybeSyncDock(snap, false);
  }

  function clockText(ms) {
    var d = new Date(ms);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function renderScore(snap) {
    var scoreEl = $('slack-score');
    var tierEl = $('slack-tier');
    var quoteEl = $('slack-quote');
    var ring = $('score-ring');
    var c = 2 * Math.PI * 38;

    if (snap.score === null) {
      if (scoreEl) scoreEl.textContent = '--';
      if (ring) {
        ring.setAttribute('stroke-dasharray', '0 ' + c.toFixed(1));
        ring.style.stroke = '#c3d6e6';
      }
    } else {
      if (scoreEl) scoreEl.textContent = String(snap.score);
      if (ring) {
        ring.setAttribute('stroke-dasharray', ((c * snap.score) / 100).toFixed(1) + ' ' + c.toFixed(1));
        ring.style.stroke = snap.tier.color;
      }
    }
    if (tierEl) {
      tierEl.textContent = snap.tier.label;
      tierEl.style.color = snap.tier.color;
    }
    if (quoteEl) quoteEl.textContent = snap.quote;
  }

  function renderStats(snap) {
    var keysEl = $('keys-val');
    if (keysEl) keysEl.textContent = fmtInt(state.keys);
    var clicksEl = $('clicks-val');
    if (clicksEl) clicksEl.textContent = fmtInt(state.clicks);
    var slackEl = $('slack-time-val');
    if (slackEl) slackEl.textContent = snap.score === null ? '—' : fmtHMShort(snap.slackSecs);
    var hintEl = $('stats-hint');
    if (hintEl) {
      hintEl.hidden = state.statsReady;
      hintEl.textContent = '系统统计未开启，摸鱼指数暂不可用';
    }
  }

  function renderTimeline(snap) {
    var cfg = state.cfg;
    var a = snap.a;
    var span = Math.max(1, a.e - a.s);

    var pos = function (t) {
      return clamp((t - a.s) / span, 0, 1) * 100;
    };

    var tlFill = $('tl-fill');
    if (tlFill) tlFill.style.width = (clamp((snap.now - a.s) / span, 0, 1) * 100).toFixed(1) + '%';
    var cursor = $('tl-cursor');
    if (cursor) cursor.style.left = (clamp((snap.now - a.s) / span, 0, 1) * 100).toFixed(1) + '%';

    var startNode = $('tl-start-node');
    if (startNode) startNode.style.left = '0%';
    var endNode = $('tl-end-node');
    if (endNode) endNode.style.left = '100%';

    var startEl = $('tl-start');
    if (startEl) startEl.textContent = cfg.start;
    var endEl = $('tl-end');
    if (endEl) endEl.textContent = minToHHMM((snap.g.sm + snap.g.len) % 1440);

    var nodeStart = $('tl-lunch-start-node');
    var nodeEnd = $('tl-lunch-end-node');
    var lunchStartEl = $('tl-lunch-start');
    var lunchEndEl = $('tl-lunch-end');

    if (cfg.lunch && a.ls !== null) {
      if (nodeStart) {
        nodeStart.hidden = false;
        nodeStart.style.left = pos(a.ls) + '%';
      }
      if (nodeEnd) {
        nodeEnd.hidden = false;
        nodeEnd.style.left = pos(a.le) + '%';
      }
      if (lunchStartEl) lunchStartEl.textContent = cfg.lunchStart;
      if (lunchEndEl) lunchEndEl.textContent = cfg.lunchEnd;
    } else {
      if (nodeStart) nodeStart.hidden = true;
      if (nodeEnd) nodeEnd.hidden = true;
    }
  }

  /* ---------------- 桌面 Dock 与气泡 ---------------- */

  function maybeSyncDock(snap, force) {
    var k = host();
    if (!k || !k.dock || typeof k.dock.set !== 'function') return;

    var now = snap.now;
    var nativeCd = !!k.dock.supportsCountdown;
    var quick = !!k.dock.supportsQuickAction;
    var meta = phaseMeta(snap);
    var bucket = Math.round(snap.pct * 20);
    var sig = [snap.phaseKey, snap.target, meta.badge, bucket, snap.score, state.cfg.start, state.cfg.end, state.cfg.salary].join('|');

    if (!force) {
      if (now - state.lastDockAt < (nativeCd ? 15000 : 1000)) return;
      if (sig === state.lastDockSig) return;
    }

    var payload = {
      value: snap.phaseKey === 'after' ? '已下班' : fmtClock(snap.remainMs),
      unit: meta.unit,
      badge: meta.badge,
      tooltip: '今日已赚 ' + fmtMoney(snap.earned) + (snap.score === null ? '' : ' · 摸鱼 ' + snap.score + ' 分'),
      accent: snap.phaseKey === 'lunch' ? 'amber' : snap.phaseKey === 'after' ? 'lime' : 'violet'
    };
    if (k.dock.supportsProgress !== false) payload.progress = snap.pct;

    if (nativeCd && snap.phaseKey !== 'after' && snap.remainMs > 0) {
      payload.countdownTo = snap.target;
    }
    if (snap.phaseKey === 'after') {
      payload.value = '已下班';
      payload.progress = 1;
    }
    if (quick) {
      payload.quickAction = {
        id: 'peek',
        label: '战绩',
        tooltip: '看一眼今天的摸鱼战绩'
      };
    }

    state.lastDockSig = sig;
    state.lastDockAt = now;
    try {
      var r = k.dock.set(payload);
      if (r && typeof r.catch === 'function') r.catch(function () {});
    } catch (err) {
      /* 宿主不支持时静默降级 */
    }
  }

  function showBubble(payload) {
    var k = host();
    if (!k || !k.bubble || typeof k.bubble.show !== 'function') return;
    try {
      var r = k.bubble.show(payload);
      if (r && typeof r.catch === 'function') r.catch(function () {});
    } catch (err) {
      /* ignore */
    }
  }

  function maybeAnnounce(snap) {
    if (state.lastPhase === null) {
      state.lastPhase = snap.phaseKey;
      return;
    }
    if (state.lastPhase === snap.phaseKey) return;
    var prev = state.lastPhase;
    state.lastPhase = snap.phaseKey;

    if (snap.phaseKey === 'morning' && prev === 'before') {
      showBubble({ icon: '🌤️', title: '开工啦', sub: '距离午休 ' + fmtClock(snap.remainMs), accent: 'violet', ttlMs: 6000 });
    } else if (snap.phaseKey === 'lunch' && prev === 'morning') {
      showBubble({ icon: '🍚', title: '午休时间到', sub: '今天已赚 ' + fmtMoney(snap.earned) + '，饭要慢慢吃', accent: 'amber', ttlMs: 6000 });
    } else if (snap.phaseKey === 'afternoon' && prev === 'lunch') {
      showBubble({ icon: '☕', title: '下午场开始', sub: '距离下班 ' + fmtClock(snap.remainMs), accent: 'violet', ttlMs: 6000 });
    } else if (snap.phaseKey === 'after' && prev !== 'after') {
      showBubble({
        icon: '🌙',
        title: '下班啦！',
        sub: '摸鱼 ' + (snap.score === null ? '--' : snap.score) + ' 分 · 今天已赚 ' + fmtMoney(snap.earned),
        accent: 'amber',
        ttlMs: 12000
      });
    }
  }

  function peekBubble() {
    var snap = compute(Date.now());
    var scoreText = snap.score === null ? '--' : String(snap.score);
    showBubble({
      icon: '🐟',
      title: '摸鱼 ' + scoreText + ' 分 · ' + snap.tier.label,
      sub: '已赚 ' + fmtMoney(snap.earned) + ' · 击键 ' + fmtInt(state.keys) + ' · 点击 ' + fmtInt(state.clicks),
      accent: 'violet',
      ttlMs: 6000
    });
  }

  /* ---------------- 存储 ---------------- */

  function storeGet(key) {
    var k = host();
    if (!k || !k.storage || typeof k.storage.get !== 'function') return Promise.resolve(null);
    return Promise.resolve(k.storage.get(key)).catch(function () {
      return null;
    });
  }

  function storeSet(key, value) {
    var k = host();
    if (!k || !k.storage || typeof k.storage.set !== 'function') return Promise.resolve(false);
    return Promise.resolve(k.storage.set(key, value))
      .then(function (r) {
        return !(r && r.ok === false);
      })
      .catch(function () {
        return false;
      });
  }

  /* ---------------- 配置 ---------------- */

  function normalizeCfg(raw) {
    var cfg = copy(DEFAULTS);
    if (!raw || typeof raw !== 'object') return cfg;
    if (hhmmToMin(raw.start) !== null) cfg.start = raw.start;
    if (hhmmToMin(raw.end) !== null) cfg.end = raw.end;
    cfg.lunch = raw.lunch !== false;
    if (hhmmToMin(raw.lunchStart) !== null) cfg.lunchStart = raw.lunchStart;
    if (hhmmToMin(raw.lunchEnd) !== null) cfg.lunchEnd = raw.lunchEnd;
    var salary = Number(raw.salary);
    if (isFinite(salary) && salary >= 0 && salary <= 99999) cfg.salary = Math.round(salary);
    var g = geo(cfg);
    if (g.len <= 0 || (cfg.lunch && g.lunchMins <= 0)) return copy(DEFAULTS);
    return cfg;
  }

  function validateDraft(draft) {
    var g = geo(draft);
    if (draft.start === draft.end) return '上下班时间不能相同';
    if (hhmmToMin(draft.start) === null || hhmmToMin(draft.end) === null) return '时间格式不正确';
    if (draft.lunch) {
      var lsm = hhmmToMin(draft.lunchStart);
      var lem = hhmmToMin(draft.lunchEnd);
      if (lsm === null || lem === null) return '午休时间格式不正确';
      if (draft.lunchStart === draft.lunchEnd) return '午休开始与结束不能相同';
      if (g.ls === null || g.le === null) return '午休时间不完整';
      if (g.ls >= g.len) return '午休需落在上班时间内';
      if (g.le > g.len) return '午休结束不能晚于下班';
      if (g.le <= g.ls) return '午休结束需晚于午休开始';
    }
    var salary = Number(draft.salary);
    if (!isFinite(salary) || salary < 0 || salary > 99999) return '日薪需在 0 - 99999 元之间';
    return '';
  }

  function updateCfgSummary() {
    var draft = readDraft();
    var summary = $('cfg-summary');
    var errEl = $('cfg-error');
    if (errEl) errEl.hidden = true;
    if (!summary) return;
    var g = geo(draft);
    var totalSecs = Math.max(60, (g.len - (draft.lunch ? g.lunchMins : 0)) * 60);
    var salary = num(draft.salary, 0);
    summary.textContent = '今日工时 ' + fmtHM(totalSecs) + ' · 时薪 ' + fmtMoney((salary / totalSecs) * 3600);
    var chips = document.querySelectorAll('[data-salary]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('active', Number(chips[i].getAttribute('data-salary')) === Math.round(num(draft.salary, -1)));
    }
  }

  function readDraft() {
    return {
      start: ($('inp-start') || {}).value || DEFAULTS.start,
      end: ($('inp-end') || {}).value || DEFAULTS.end,
      lunch: !!($('chk-lunch') || {}).checked,
      lunchStart: ($('inp-lunch-start') || {}).value || DEFAULTS.lunchStart,
      lunchEnd: ($('inp-lunch-end') || {}).value || DEFAULTS.lunchEnd,
      salary: num(($('inp-salary') || {}).value, 0)
    };
  }

  function fillDraft(cfg) {
    if ($('inp-start')) $('inp-start').value = cfg.start;
    if ($('inp-end')) $('inp-end').value = cfg.end;
    if ($('chk-lunch')) $('chk-lunch').checked = !!cfg.lunch;
    if ($('inp-lunch-start')) $('inp-lunch-start').value = cfg.lunchStart;
    if ($('inp-lunch-end')) $('inp-lunch-end').value = cfg.lunchEnd;
    if ($('inp-salary')) $('inp-salary').value = String(cfg.salary);
    syncLunchFields();
    updateCfgSummary();
  }

  function syncLunchFields() {
    var on = !!($('chk-lunch') || {}).checked;
    var fields = $('lunch-fields');
    if (fields) {
      fields.classList.toggle('disabled', !on);
      fields.style.opacity = on ? '1' : '0.45';
      fields.style.pointerEvents = on ? 'auto' : 'none';
    }
  }

  function saveConfig() {
    var draft = readDraft();
    var err = validateDraft(draft);
    var errEl = $('cfg-error');
    if (err) {
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = err;
      }
      return;
    }
    if (errEl) errEl.hidden = true;
    state.cfg = normalizeCfg(draft);
    state.holdScore = null;
    storeSet(CFG_KEY, state.cfg);
    closeDrawers();
    renderAll(Date.now());
    maybeSyncDock(compute(Date.now()), true);
    showToast('设置已更新 · 时薪 ' + fmtMoney(state.snap ? state.snap.perSec * 3600 : 0));
  }

  /* ---------------- 战绩 ---------------- */

  function sanitizeHistory(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    for (var i = 0; i < raw.length && out.length < MAX_HISTORY; i++) {
      var r = raw[i];
      if (!r || typeof r !== 'object' || typeof r.d !== 'string') continue;
      out.push({
        d: r.d.slice(0, 10),
        ts: num(r.ts, 0),
        earned: num(r.earned, 0),
        pct: clamp(num(r.pct, 0), 0, 1),
        index: typeof r.index === 'number' && isFinite(r.index) ? clamp(Math.round(r.index), 0, 100) : null,
        tier: String(r.tier || ''),
        keys: num(r.keys, 0),
        clicks: num(r.clicks, 0),
        start: String(r.start || ''),
        end: String(r.end || '')
      });
    }
    return out;
  }

  function saveRecord() {
    var snap = compute(Date.now());
    if (snap.phaseKey === 'before' && snap.earned === 0) {
      showToast('还没到上班时间，开工后再存战绩吧');
      return;
    }
    var rec = {
      d: todayIso(snap.now),
      ts: snap.now,
      earned: Math.round(snap.earned * 100) / 100,
      pct: Math.round(snap.pct * 100) / 100,
      index: snap.score,
      tier: snap.tier.label,
      keys: Math.round(num(state.keys, 0)),
      clicks: Math.round(num(state.clicks, 0)),
      start: state.cfg.start,
      end: state.cfg.end
    };
    var next = [rec];
    for (var i = 0; i < state.history.length; i++) {
      if (state.history[i].d !== rec.d) next.push(state.history[i]);
    }
    state.history = next.slice(0, MAX_HISTORY);
    storeSet(HIST_KEY, state.history);
    renderHistory();
    showToast('战绩已保存 · 摸鱼 ' + (rec.index === null ? '--' : rec.index) + ' 分 · ' + fmtMoney(rec.earned));
  }

  function renderHistory() {
    var count = state.history.length;
    var badge = $('history-count');
    if (badge) badge.textContent = String(count);
    var headCount = $('history-head-count');
    if (headCount) headCount.textContent = count ? '(' + count + ')' : '';

    var list = $('history-list');
    var empty = $('history-empty');
    if (!list) return;
    while (list.firstChild) list.removeChild(list.firstChild);
    if (empty) empty.hidden = count > 0;
    if (!count) return;

    for (var i = 0; i < state.history.length; i++) {
      var r = state.history[i];
      var item = document.createElement('div');
      item.className = 'history-item';

      var main = document.createElement('div');
      main.className = 'hi-main';
      var date = document.createElement('span');
      date.className = 'hi-date';
      date.textContent = shortDate(r.d);
      var tier = document.createElement('span');
      tier.className = 'hi-tier';
      tier.textContent = r.tier || '—';
      main.appendChild(date);
      main.appendChild(tier);

      var money = document.createElement('span');
      money.className = 'hi-earned';
      money.textContent = fmtMoney(r.earned);

      var sub = document.createElement('div');
      sub.className = 'hi-sub';
      var s1 = document.createElement('span');
      s1.textContent = '摸鱼 ' + (r.index === null ? '--' : r.index) + ' 分';
      var s2 = document.createElement('span');
      s2.textContent = '进度 ' + Math.round(r.pct * 100) + '%';
      var s3 = document.createElement('span');
      s3.textContent = '击键 ' + fmtInt(r.keys);
      sub.appendChild(s1);
      sub.appendChild(s2);
      sub.appendChild(s3);

      item.appendChild(main);
      item.appendChild(money);
      item.appendChild(sub);
      list.appendChild(item);
    }
  }

  /* ---------------- 海报 ---------------- */

  var POSTER_W = 1080;
  var POSTER_H = 1440;
  var FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif';

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function postText(ctx, text, x, y, size, weight, color, align) {
    ctx.font = (weight || 400) + ' ' + size + 'px ' + FONT;
    ctx.fillStyle = color;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, y);
  }

  function wrapText(ctx, text, maxWidth, maxLines) {
    var lines = [];
    var line = '';
    for (var i = 0; i < text.length; i++) {
      var test = line + text.charAt(i);
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = text.charAt(i);
        if (lines.length >= maxLines - 1) break;
      } else {
        line = test;
      }
    }
    if (line && lines.length < maxLines) lines.push(line);
    return lines;
  }

  function loadImage(src) {
    return new Promise(function (resolve) {
      if (!src) return resolve(null);
      var img = new Image();
      var done = false;
      var timer = setTimeout(function () {
        if (!done) {
          done = true;
          resolve(null);
        }
      }, 4000);
      img.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(null);
      };
      img.src = src;
    });
  }

  function drawCatFace(ctx, cx, cy, r) {
    ctx.save();
    var bg = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    bg.addColorStop(0, '#f3f9ff');
    bg.addColorStop(1, '#ddebfb');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    var s = r / 64;
    ctx.translate(cx, cy);
    ctx.strokeStyle = '#6d93b3';
    ctx.lineWidth = 3 * s;
    ctx.lineJoin = 'round';

    /* 耳朵 */
    ctx.beginPath();
    ctx.moveTo(-30 * s, -6 * s);
    ctx.lineTo(-34 * s, -36 * s);
    ctx.lineTo(-10 * s, -22 * s);
    ctx.closePath();
    ctx.moveTo(30 * s, -6 * s);
    ctx.lineTo(34 * s, -36 * s);
    ctx.lineTo(10 * s, -22 * s);
    ctx.closePath();
    ctx.stroke();

    /* 脸 */
    ctx.beginPath();
    ctx.ellipse(0, 4 * s, 34 * s, 29 * s, 0, 0, Math.PI * 2);
    ctx.stroke();

    /* 眼睛 */
    ctx.fillStyle = '#5b84a6';
    ctx.beginPath();
    ctx.ellipse(-13 * s, 2 * s, 4.2 * s, 5.6 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(13 * s, 2 * s, 4.2 * s, 5.6 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    /* 鼻子与嘴 */
    ctx.fillStyle = '#e79a9a';
    ctx.beginPath();
    ctx.moveTo(0, 12 * s);
    ctx.lineTo(-4 * s, 7 * s);
    ctx.lineTo(4 * s, 7 * s);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#6d93b3';
    ctx.beginPath();
    ctx.moveTo(0, 12 * s);
    ctx.lineTo(0, 16 * s);
    ctx.quadraticCurveTo(-5 * s, 21 * s, -9 * s, 17 * s);
    ctx.moveTo(0, 16 * s);
    ctx.quadraticCurveTo(5 * s, 21 * s, 9 * s, 17 * s);
    ctx.stroke();

    /* 胡须 */
    ctx.strokeStyle = 'rgba(109,147,179,0.7)';
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.moveTo(-18 * s, 15 * s);
    ctx.lineTo(-40 * s, 12 * s);
    ctx.moveTo(-18 * s, 19 * s);
    ctx.lineTo(-40 * s, 24 * s);
    ctx.moveTo(18 * s, 15 * s);
    ctx.lineTo(40 * s, 12 * s);
    ctx.moveTo(18 * s, 19 * s);
    ctx.lineTo(40 * s, 24 * s);
    ctx.stroke();

    ctx.restore();
  }

  function drawAvatar(ctx, img, cx, cy, r) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
    ctx.fillStyle = '#e8f3ff';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    var bg = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    bg.addColorStop(0, '#fbfdff');
    bg.addColorStop(1, '#eaf3ff');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    if (img) {
      var iw = img.naturalWidth || img.width;
      var ih = img.naturalHeight || img.height;
      if (iw > 0 && ih > 0) {
        var scale = Math.min((r * 2) / iw, (r * 2) / ih) * 0.94;
        var dw = iw * scale;
        var dh = ih * scale;
        ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
      }
    } else {
      drawCatFace(ctx, cx, cy, r * 0.92);
    }
    ctx.restore();

    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.arc(cx, cy, r + 3.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawPosterCard(ctx, x, y, w, h) {
    ctx.save();
    ctx.shadowColor = 'rgba(72,118,160,0.14)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    roundRect(ctx, x, y, w, h, 38);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, h, 38);
    ctx.stroke();
    ctx.restore();
  }

  async function buildPoster(snap, now) {
    var cv = document.createElement('canvas');
    cv.width = POSTER_W;
    cv.height = POSTER_H;
    var ctx = cv.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');

    /* 背景 */
    var bg = ctx.createLinearGradient(0, 0, POSTER_W * 0.7, POSTER_H);
    bg.addColorStop(0, '#f9fcff');
    bg.addColorStop(0.52, '#eaf5ff');
    bg.addColorStop(1, '#e2f0fe');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, POSTER_W, POSTER_H);

    var glowA = ctx.createRadialGradient(960, 40, 0, 960, 40, 420);
    glowA.addColorStop(0, 'rgba(191,224,255,0.7)');
    glowA.addColorStop(1, 'rgba(191,224,255,0)');
    ctx.fillStyle = glowA;
    ctx.fillRect(540, 0, 540, 500);

    var glowB = ctx.createRadialGradient(60, 1330, 0, 60, 1330, 460);
    glowB.addColorStop(0, 'rgba(205,232,255,0.6)');
    glowB.addColorStop(1, 'rgba(205,232,255,0)');
    ctx.fillStyle = glowB;
    ctx.fillRect(0, 860, 540, 580);

    /* 顶部标识 */
    ctx.save();
    ctx.shadowColor = 'rgba(72,118,160,0.18)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 72, 58, 72, 72, 24);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#3f8ee8';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.arc(108, 94, 19, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(108, 80);
    ctx.lineTo(108, 94);
    ctx.lineTo(119, 99);
    ctx.stroke();

    postText(ctx, '摸鱼倒计时', 166, 96, 46, 700, '#164a75');
    postText(ctx, 'KuroCat · 今日效率战报 · ' + dateLabel(now), 166, 136, 21, 400, '#7d95ab');

    var avatar = state.avatarSrc ? await loadImage(state.avatarSrc) : null;
    drawAvatar(ctx, avatar, 944, 116, 62);
    postText(ctx, state.petMeta && state.petMeta.name ? String(state.petMeta.name) : '你的猫', 944, 210, 20, 500, '#7d95ab', 'center');

    /* 收入卡 */
    drawPosterCard(ctx, 72, 246, 936, 392);

    postText(ctx, '今日已赚', 116, 318, 26, 400, '#8aa2b8');
    postText(ctx, fmtMoney(snap.earned), 112, 466, 132, 700, '#cf8a2e');

    postText(ctx, '时薪 ' + fmtMoney(snap.perSec * 3600), 1008, 340, 30, 600, '#3a5a75', 'right');
    postText(ctx, '已工作 ' + fmtHM(snap.workedSecs), 1008, 390, 23, 400, '#7d95ab', 'right');
    postText(ctx, '日薪 ' + fmtMoney(state.cfg.salary), 1008, 432, 23, 400, '#7d95ab', 'right');

    /* 进度条 */
    var barX = 116;
    var barY = 512;
    var barW = 848;
    var barH = 16;
    ctx.fillStyle = '#eef6ff';
    roundRect(ctx, barX, barY, barW, barH, 8);
    ctx.fill();
    if (snap.pct > 0.002) {
      var fillW = Math.max(barH, barW * clamp(snap.pct, 0, 1));
      var gold = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      gold.addColorStop(0, '#f6d8a8');
      gold.addColorStop(1, '#cf8a2e');
      ctx.fillStyle = gold;
      roundRect(ctx, barX, barY, fillW, barH, 8);
      ctx.fill();
    }

    postText(ctx, '工作进度 ' + Math.round(snap.pct * 100) + '%', 116, 566, 21, 400, '#7d95ab');
    postText(ctx, '下班 ' + minToHHMM((snap.g.sm + snap.g.len) % 1440), 964, 566, 21, 400, '#7d95ab', 'right');

    var phaseText = snap.phaseKey === 'after'
      ? '已下班 · 加班 ' + fmtClock(snap.overtimeMs)
      : phaseMeta(snap).chip + ' · 距离' + (snap.phaseKey === 'lunch' ? '下午开工' : snap.phaseKey === 'morning' ? '午休' : snap.phaseKey === 'before' ? '上班' : '下班') + ' ' + fmtClock(snap.remainMs);
    postText(ctx, phaseText, 116, 606, 28, 600, '#164a75');

    /* 摸鱼卡 */
    drawPosterCard(ctx, 72, 664, 936, 384);

    var ringCx = 226;
    var ringCy = 852;
    var ringR = 100;
    ctx.lineWidth = 15;
    ctx.strokeStyle = '#e7f1fb';
    ctx.beginPath();
    ctx.arc(ringCx, ringCy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    var score = snap.score;
    if (score !== null) {
      ctx.strokeStyle = snap.tier.color;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(ringCx, ringCy, ringR, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * score) / 100);
      ctx.stroke();
    }

    postText(ctx, score === null ? '--' : String(score), ringCx, ringCy + 22, 62, 700, '#164a75', 'center');
    postText(ctx, '/ 100', ringCx, ringCy + 60, 19, 400, '#8aa2b8', 'center');

    postText(ctx, '摸鱼指数 · ' + snap.tier.label, 392, 736, 32, 700, '#3a5a75');

    ctx.font = '400 23px ' + FONT;
    var lines = wrapText(ctx, snap.quote, 566, 2);
    for (var i = 0; i < lines.length; i++) {
      postText(ctx, lines[i], 392, 786 + i * 36, 23, 400, '#6b859c');
    }

    var boxes = [
      { label: '击键', value: fmtInt(state.keys) },
      { label: '点击', value: fmtInt(state.clicks) },
      { label: '带薪摸鱼', value: score === null ? '—' : fmtHMShort(snap.slackSecs) }
    ];
    for (var b = 0; b < boxes.length; b++) {
      var bx = 392 + b * 182;
      ctx.fillStyle = '#f2f8ff';
      roundRect(ctx, bx, 856, 168, 92, 18);
      ctx.fill();
      postText(ctx, boxes[b].label, bx + 16, 888, 18, 400, '#8aa2b8');
      postText(ctx, boxes[b].value, bx + 16, 928, 30, 700, '#3a5a75');
    }

    postText(ctx, '日薪 ' + fmtMoney(state.cfg.salary) + ' · ' + state.cfg.start + '-' + minToHHMM((snap.g.sm + snap.g.len) % 1440) + (state.cfg.lunch ? ' · 午休 ' + state.cfg.lunchStart + '-' + state.cfg.lunchEnd : ' · 无午休'), 392, 1006, 19, 400, '#8aa2b8');

    /* 时间轴卡 */
    drawPosterCard(ctx, 72, 1078, 936, 186);
    postText(ctx, '今日时间轴', 116, 1122, 22, 400, '#8aa2b8');

    var tx = 116;
    var tw = 848;
    var ty = 1166;
    var span = Math.max(1, snap.a.e - snap.a.s);
    var tpos = function (t) {
      return tx + clamp((t - snap.a.s) / span, 0, 1) * tw;
    };

    ctx.fillStyle = '#e7f1fb';
    roundRect(ctx, tx, ty, tw, 8, 4);
    ctx.fill();

    var elapsed = clamp((snap.now - snap.a.s) / span, 0, 1);
    ctx.fillStyle = '#9fcdf3';
    roundRect(ctx, tx, ty, Math.max(8, tw * elapsed), 8, 4);
    ctx.fill();

    var nodes = [
      { t: snap.a.s, label: state.cfg.start, name: '上班' },
      { t: snap.a.e, label: minToHHMM((snap.g.sm + snap.g.len) % 1440), name: '下班' }
    ];
    if (state.cfg.lunch && snap.a.ls !== null) {
      nodes.splice(1, 0, { t: snap.a.ls, label: state.cfg.lunchStart, name: '午休' });
      nodes.splice(2, 0, { t: snap.a.le, label: state.cfg.lunchEnd, name: '回工位' });
    }

    for (var n = 0; n < nodes.length; n++) {
      var nx = tpos(nodes[n].t);
      var align = n === 0 ? 'left' : n === nodes.length - 1 ? 'right' : 'center';
      if (align !== 'center') nx = n === 0 ? tx : tx + tw;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(nx, ty + 4, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#5c9fdd';
      ctx.beginPath();
      ctx.arc(nx, ty + 4, 4, 0, Math.PI * 2);
      ctx.fill();
      postText(ctx, nodes[n].label, nx, ty + 40, 21, 600, '#3a5a75', align);
      postText(ctx, nodes[n].name, nx, ty + 66, 17, 400, '#8aa2b8', align);
    }

    /* 页脚 */
    ctx.strokeStyle = 'rgba(104,154,196,0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(72, 1306);
    ctx.lineTo(1008, 1306);
    ctx.stroke();

    postText(ctx, '月蚀水 · MIT 开源', 72, 1344, 22, 500, '#7d95ab');
    postText(ctx, '纯本地统计 · 零外网 · 不记录按键内容', 1008, 1344, 21, 400, '#93a9bd', 'right');

    var qi = Math.floor(now / DAY) % QUOTES.length;
    postText(ctx, QUOTES[qi], 540, 1382, 24, 400, '#8aa2b8', 'center');
    postText(ctx, 'KCS-SLACK-TIMER · v' + VERSION + ' · 生成于 ' + dateLabel(now) + ' ' + clockText(now), 540, 1414, 17, 400, '#a8bbca', 'center');

    return cv.toDataURL('image/png');
  }

  async function exportPoster() {
    if (state.posterBusy) return;
    var k = host();
    if (!k || !k.image || (typeof k.image.savePng !== 'function' && typeof k.image.copyPng !== 'function')) {
      showToast('当前客户端不支持图片导出');
      return;
    }
    state.posterBusy = true;
    var btn = $('btn-poster');
    var label = $('poster-label');
    if (btn) btn.disabled = true;
    if (label) label.textContent = '生成中…';
    try {
      var snap = compute(Date.now());
      var dataUrl = await buildPoster(snap, snap.now);
      var filename = '摸鱼战绩-' + todayIso(snap.now) + '.png';
      var saved = false;
      if (typeof k.image.savePng === 'function') {
        try {
          var res = await k.image.savePng(dataUrl, filename);
          saved = !(res && res.cancelled === true);
        } catch (err) {
          saved = false;
        }
      }
      if (saved) {
        showToast('海报已保存，去发朋友圈吧');
      } else if (typeof k.image.copyPng === 'function') {
        try {
          await k.image.copyPng(dataUrl);
          showToast('海报已复制到剪贴板');
        } catch (err) {
          showToast('海报导出失败，请稍后再试');
        }
      } else {
        showToast('海报导出失败，请稍后再试');
      }
    } catch (err) {
      showToast('海报生成失败，请稍后再试');
    } finally {
      state.posterBusy = false;
      if (btn) btn.disabled = false;
      if (label) label.textContent = '导出分享海报';
    }
  }

  /* ---------------- 抽屉与交互 ---------------- */

  function openDrawer(el) {
    if (!el) return;
    closeDrawers(true);
    state.openDrawer = el;
    var scrim = $('drawer-scrim');
    if (scrim) scrim.hidden = false;
    el.hidden = false;
    el.style.animation = 'none';
    void el.offsetHeight;
    el.style.animation = '';
  }

  function closeDrawers(silent) {
    var drawer = $('drawer');
    var hist = $('history-drawer');
    if (drawer) drawer.hidden = true;
    if (hist) hist.hidden = true;
    var scrim = $('drawer-scrim');
    if (scrim) scrim.hidden = true;
    state.openDrawer = null;
    if (!silent) {
      /* 关闭时无需额外动作 */
    }
  }

  function showToast(text) {
    var el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () {
        el.hidden = true;
      }, 220);
    }, 2600);
  }

  function bind() {
    var settings = $('btn-settings');
    if (settings) {
      settings.addEventListener('click', function () {
        fillDraft(state.cfg);
        openDrawer($('drawer'));
      });
    }

    var closeBtn = $('btn-drawer-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { closeDrawers(); });
    var histClose = $('btn-history-close');
    if (histClose) histClose.addEventListener('click', function () { closeDrawers(); });
    var scrim = $('drawer-scrim');
    if (scrim) scrim.addEventListener('click', function () { closeDrawers(); });

    var saveCfg = $('btn-save-config');
    if (saveCfg) saveCfg.addEventListener('click', saveConfig);

    var resetCfg = $('btn-reset-config');
    if (resetCfg) {
      resetCfg.addEventListener('click', function () {
        state.cfg = copy(DEFAULTS);
        state.holdScore = null;
        storeSet(CFG_KEY, state.cfg);
        fillDraft(state.cfg);
        renderAll(Date.now());
        maybeSyncDock(compute(Date.now()), true);
        showToast('已恢复默认设置');
      });
    }

    var lunch = $('chk-lunch');
    if (lunch) {
      lunch.addEventListener('change', function () {
        syncLunchFields();
        updateCfgSummary();
      });
    }

    var inputs = ['inp-start', 'inp-end', 'inp-lunch-start', 'inp-lunch-end', 'inp-salary'];
    inputs.forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', updateCfgSummary);
    });

    var presets = document.querySelectorAll('[data-salary]');
    for (var i = 0; i < presets.length; i++) {
      presets[i].addEventListener('click', function (ev) {
        var v = ev.currentTarget.getAttribute('data-salary');
        var sal = $('inp-salary');
        if (sal) sal.value = v;
        updateCfgSummary();
      });
    }

    var saveBtn = $('btn-save');
    if (saveBtn) saveBtn.addEventListener('click', saveRecord);
    var posterBtn = $('btn-poster');
    if (posterBtn) posterBtn.addEventListener('click', function () { void exportPoster(); });

    var histBtn = $('btn-history');
    if (histBtn) {
      histBtn.addEventListener('click', function () {
        renderHistory();
        openDrawer($('history-drawer'));
      });
    }

    var clearBtn = $('btn-clear-history');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        if (!state.clearArmed) {
          state.clearArmed = true;
          clearBtn.textContent = '再点一次确认清空';
          clearTimeout(state.clearTimer);
          state.clearTimer = setTimeout(function () {
            state.clearArmed = false;
            clearBtn.textContent = '清空战绩';
          }, 3200);
          return;
        }
        state.clearArmed = false;
        clearTimeout(state.clearTimer);
        clearBtn.textContent = '清空战绩';
        state.history = [];
        storeSet(HIST_KEY, state.history);
        renderHistory();
        showToast('战绩已清空');
      });
    }

    var histPoster = $('btn-history-poster');
    if (histPoster) {
      histPoster.addEventListener('click', function () {
        closeDrawers();
        void exportPoster();
      });
    }

    var source = $('btn-source');
    if (source) {
      source.addEventListener('click', function () {
        var k = host();
        if (k && k.window && typeof k.window.openSource === 'function') {
          try {
            k.window.openSource();
          } catch (err) {
            /* ignore */
          }
        } else {
          showToast('当前客户端不支持打开源码页');
        }
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') closeDrawers();
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        refreshDay();
        renderAll(Date.now());
      }
    });

    var k = host();
    if (k && typeof k.on === 'function') {
      try {
        k.on('activity-tick', function (day) {
          if (day && typeof day === 'object' && (!day.date || day.date === state.dayKey)) {
            state.statsReady = true;
            ingestDay(day);
            renderAll(Date.now());
          }
        });
        k.on('pet-changed', function (meta) {
          applyMeta(meta);
        });
        k.on('dock-action', function (payload) {
          if (!payload) return;
          var id = payload.id || payload.action || payload.quickAction;
          if (id === 'peek') peekBubble();
        });
      } catch (err) {
        /* ignore */
      }
    }
  }

  /* ---------------- 宿主数据 ---------------- */

  function ingestDay(day) {
    if (!day) return;
    state.keys = num(day.totalKeys, num(day.keys, state.keys));
    state.clicks = num(day.totalClicks, num(day.clicks, state.clicks));
  }

  function refreshDay() {
    var k = host();
    if (!k || !k.activity || typeof k.activity.getDay !== 'function') {
      state.statsReady = false;
      return Promise.resolve();
    }
    state.dayKey = todayIso();
    return Promise.resolve(k.activity.getDay(state.dayKey))
      .then(function (day) {
        state.statsReady = true;
        ingestDay(day);
        renderAll(Date.now());
      })
      .catch(function () {
        state.statsReady = false;
        renderAll(Date.now());
      });
  }

  function applyMeta(meta) {
    if (!meta || typeof meta !== 'object') return;
    state.petMeta = meta;
    var img = $('avatar-img');
    var fb = $('avatar-fallback');
    var src = typeof meta.avatarDataUrl === 'string' ? meta.avatarDataUrl : '';
    if (/^data:image\//.test(src)) {
      state.avatarSrc = src;
      if (img) {
        img.hidden = false;
        img.onerror = function () {
          img.hidden = true;
          if (fb) fb.hidden = false;
          state.avatarSrc = null;
        };
        img.src = src;
      }
      if (fb) fb.hidden = true;
    } else {
      state.avatarSrc = null;
      if (img) img.hidden = true;
      if (fb) fb.hidden = false;
    }
  }

  /* ---------------- 启动 ---------------- */

  function startTick() {
    if (state.tickTimer) clearInterval(state.tickTimer);
    state.tickTimer = setInterval(function () {
      var now = Date.now();
      var key = todayIso(now);
      if (key !== state.dayKey) {
        state.dayKey = key;
        state.holdScore = null;
        state.lastPhase = null;
        refreshDay();
      }
      renderAll(now);
    }, 400);
  }

  async function boot() {
    bind();

    var k = host();
    if (k && typeof k.ready === 'function') {
      try {
        var info = await k.ready();
        if (info && info.petMeta) applyMeta(info.petMeta);
        if (info && info.locale) document.documentElement.setAttribute('lang', String(info.locale).slice(0, 5));
      } catch (err) {
        /* 握手失败不影响本地计时 */
      }
    }
    if (!state.petMeta && k && k.pet && typeof k.pet.getMeta === 'function') {
      try {
        applyMeta(await k.pet.getMeta());
      } catch (err) {
        /* pet.meta 不可用时使用内置猫脸 */
      }
    }

    var cfgRaw = await storeGet(CFG_KEY);
    state.cfg = normalizeCfg(cfgRaw);
    var histRaw = await storeGet(HIST_KEY);
    state.history = sanitizeHistory(histRaw);

    state.dayKey = todayIso();
    await refreshDay();
    renderHistory();
    renderAll(Date.now());
    startTick();
    maybeSyncDock(compute(Date.now()), true);

    window.addEventListener('beforeunload', function () {
      if (state.tickTimer) clearInterval(state.tickTimer);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { void boot(); });
  } else {
    void boot();
  }
})();
