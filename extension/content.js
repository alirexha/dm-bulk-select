// DM Bulk Select
// Runs in the page's own JS world (manifest "world": "MAIN") because the link of a shared reel
// or post exists only in Instagram's React props, not in the HTML.
// It only reads the page and writes to the clipboard. It sends nothing to Instagram.
(() => {
  'use strict';
  if (window.__dmbsLoaded) return;
  window.__dmbsLoaded = true;

  const NS = 'http://www.w3.org/2000/svg';
  const LINK = /\/(reels?|p|tv)\/([A-Za-z0-9_-]{5,})/;
  const OWN_HOST = /(^|\.)(instagram\.com|instagr\.am)$/;
  const QUIET_MS = 110;      // a scan step ends when the list has not changed for this long
  const MIN_STEP_MS = 140;   // shortest scan step
  const MAX_STEP_MS = 1600;  // longest wait for a slow list
  const LOAD_WAIT_MS = 6000; // how long to wait at the top for older messages
  const PAGE_GAP_MS = 350;   // pause after each page of older messages, to stay gentle
  const STEP_SHARE = 0.7;    // part of the visible height to move on each scan step

  // Every share seen in this chat. Instagram drops rows far from the screen,
  // so this map keeps them after they leave the page.
  const catalog = new Map();
  const selected = new Set();
  let threadId = null;
  let anchorKey = null;
  let scanned = false;  // the whole chat was walked once
  let job = null;       // the running scan: { stop }
  let oldestTs = 0;
  let seq = 0;
  let toastTimer = 0;
  let scrollEl = null;
  let lastChange = 0;   // time of the last change in the page

  // ---------- page data ----------

  const threadOf = () => location.pathname.match(/^\/direct\/t\/([^/]+)/)?.[1] || null;

  const fiberOf = node => {
    const k = Object.keys(node).find(n => n.startsWith('__reactFiber$'));
    return k ? node[k] : null;
  };

  function climb(fiber, test, max) {
    for (let i = 0, f = fiber; f && i < max; i++, f = f.return) {
      const p = f.memoizedProps;
      if (p && typeof p === 'object' && test(p)) return p;
    }
    return null;
  }

  // Only reels and posts on Instagram itself count. Story shares, profiles and outside links do not.
  function parseShare(card) {
    if (card.targetUrl) {
      try {
        const u = new URL(card.targetUrl, location.origin);
        const m = OWN_HOST.test(u.hostname) && LINK.exec(u.pathname);
        if (m) return { kind: m[1].startsWith('reel') ? 'reel' : m[1], code: m[2] };
      } catch { /* not a URL */ }
      return null;
    }
    return card.shortCode ? { kind: card.isReel ? 'reel' : 'p', code: card.shortCode } : null;
  }

  function readCard(button) {
    const start = fiberOf(button);
    if (!start) return null;
    const card = climb(start, p => typeof p.targetUrl === 'string' || typeof p.shortCode === 'string', 16);
    const share = card && parseShare(card);
    if (!share) return null;
    const out = climb(start, p => typeof p.outgoing === 'boolean', 60)?.outgoing;
    const ref = climb(start, p => p.currentMessageRef?.id, 120)?.currentMessageRef;
    const ts = Number(ref?.timestamp_ms ?? ref?.client__timestamp_ms) || 0;
    return { ...share, out, ts, key: `${ref?.id || 'x'}:${share.code}` };
  }

  // The message list scrolls bottom-up (flex column-reverse), so positions are kept as the
  // distance from the newest message. Loading older messages does not change that distance.
  function scroller() {
    if (scrollEl?.isConnected && scrollEl.scrollHeight > scrollEl.clientHeight + 1) return scrollEl;
    let s = document.querySelector('[role="article"]');
    while (s && s !== document.body) {
      if (s.scrollHeight > s.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(s).overflowY)) return (scrollEl = s);
      s = s.parentElement;
    }
    return null;
  }
  const isReversed = sc => getComputedStyle(sc).flexDirection === 'column-reverse';
  const distanceOf = sc => isReversed(sc) ? -sc.scrollTop : sc.scrollHeight - sc.clientHeight - sc.scrollTop;
  function setDistance(sc, d) {
    sc.scrollTop = isReversed(sc) ? -d : sc.scrollHeight - sc.clientHeight - d;
  }

  // Reads the cards on the page into the catalog. Returns the ones rendered now.
  function harvest() {
    const sc = scroller();
    const edge = sc ? sc.getBoundingClientRect().bottom : 0;
    const d = sc ? distanceOf(sc) : 0;
    const live = [];
    const done = new Set();
    for (const button of document.querySelectorAll('[role="group"] [role="button"], [role="article"] [role="button"]')) {
      const info = readCard(button);
      if (!info || done.has(info.key)) continue;
      done.add(info.key);
      let item = catalog.get(info.key);
      if (!item) {
        item = { ...info, seq: seq++ };
        catalog.set(info.key, item);
      }
      item.pos = d + edge - button.getBoundingClientRect().bottom;
      live.push({ button, item });
    }
    return live;
  }

  function noteOldest() {
    for (const g of document.querySelectorAll('[role="group"]')) {
      const f = fiberOf(g);
      const ts = f && Number(climb(f, p => p.currentMessageRef?.timestamp_ms, 30)?.currentMessageRef.timestamp_ms);
      if (ts && (!oldestTs || ts < oldestTs)) oldestTs = ts;
    }
  }

  const ordered = () => [...catalog.values()].sort((a, b) => (a.ts - b.ts) || (a.seq - b.seq));
  const linkOf = i => `https://www.instagram.com/${i.kind}/${i.code}/`;

  // ---------- UI ----------

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  const setText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const dayOf = ts => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  function button(act, label, title, cls) {
    const b = el('button', cls, label);
    b.type = 'button';
    b.dataset.act = act;
    if (title) b.title = title;
    return b;
  }

  const bar = el('div', 'dmbs-ui dmbs-bar');
  bar.setAttribute('role', 'toolbar');
  const countEl = el('span', 'dmbs-count');
  bar.append(
    countEl,
    el('span', 'dmbs-sep dmbs-idle'),
    button('all', 'All', 'Select every reel and post in this chat', 'dmbs-idle'),
    button('mine', 'Mine', 'Select only what you sent', 'dmbs-idle'),
    button('theirs', 'Theirs', 'Select only what you received', 'dmbs-idle'),
    button('clear', 'Clear', 'Clear the selection (Esc)', 'dmbs-idle'),
    el('span', 'dmbs-sep dmbs-idle'),
    button('copy', 'Copy links', 'Copy the selected links in one line', 'dmbs-primary dmbs-idle'),
    button('stop', 'Stop', 'Stop and keep what was found (Esc)', 'dmbs-stop'),
  );
  const toastEl = el('div', 'dmbs-ui dmbs-toast');
  toastEl.setAttribute('role', 'status');

  bar.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (e.detail) b.blur(); // mouse click: no leftover focus ring
    const act = b.dataset.act;
    if (act === 'stop') {
      if (job) job.stop = true;
      return;
    }
    if (job) return;
    ({
      all: () => pick(() => true),
      mine: () => pick(i => i.out === true),
      theirs: () => pick(i => i.out === false),
      clear: clearSelection,
      copy: copyLinks,
    })[act]?.();
  });

  function mountUI() {
    if (!bar.isConnected && document.body) document.body.append(bar, toastEl);
  }

  function toast(msg, ms = 3200) {
    mountUI();
    setText(toastEl, msg);
    toastEl.classList.add('dmbs-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('dmbs-show'), ms);
  }

  function makeBox() {
    const b = el('button', 'dmbs-check');
    b.type = 'button';
    b.setAttribute('role', 'checkbox');
    b.setAttribute('aria-checked', 'false');
    b.setAttribute('aria-label', 'Select this share');
    b.title = 'Select (Shift+click selects a range)';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M6.5 12.5l3.6 3.6 7.4-7.6');
    svg.append(path);
    b.append(svg);
    return b;
  }

  // Instagram must never see a press on a box: one click would open the reel, and a double
  // click would send a heart to the other person. These listeners run before Instagram's.
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend', 'keydown', 'keyup']) {
    window.addEventListener(t, e => {
      const box = e.target?.closest?.('.dmbs-check');
      if (!box) return;
      e.stopImmediatePropagation();
      if (t === 'mousedown' || t === 'click' || t === 'dblclick') e.preventDefault();
      if (t === 'click') onBox(box, e.shiftKey);
      if (t === 'keydown' && e.key === 'Escape') onEscape();
    }, true);
  }

  // ---------- selection ----------

  async function onBox(box, shift) {
    if (job) return;
    const me = catalog.get(box.dataset.key);
    if (!me) return;
    const turnOn = !selected.has(me.key);
    const from = shift && anchorKey ? catalog.get(anchorKey) : null;
    if (from && from !== me) {
      const chat = threadId;
      await walkBetween(from, me);
      if (threadId !== chat) return; // another chat was opened during the walk
      const list = ordered();
      const a = list.indexOf(from);
      const b = list.indexOf(me);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) turnOn ? selected.add(list[i].key) : selected.delete(list[i].key);
    } else {
      turnOn ? selected.add(me.key) : selected.delete(me.key);
    }
    anchorKey = me.key;
    sync();
  }

  function clearSelection() {
    selected.clear();
    anchorKey = null;
    sync();
  }

  function resetChat(id) {
    if (job) job.stop = true;
    catalog.clear();
    selected.clear();
    anchorKey = null;
    scanned = false;
    oldestTs = 0;
    scrollEl = null;
    threadId = id;
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = (fn, ms, every = 150) => new Promise(resolve => {
    const t0 = performance.now();
    (function tick() {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, every);
    })();
  });

  // Waits for rows to finish rendering after a scroll, so a busy laptop does not skip any.
  async function settle() {
    await sleep(MIN_STEP_MS);
    await until(() => performance.now() - lastChange >= QUIET_MS, MAX_STEP_MS, 40);
  }

  // A hidden tab stops rendering rows, so the walk would pass over them without reading them.
  async function waitIfHidden(me) {
    if (!document.hidden) return;
    setText(countEl, 'Paused until this tab is visible');
    await until(() => !document.hidden || me.stop, 86400000, 400);
    await settle();
  }

  function setScanning(on) {
    bar.classList.toggle('dmbs-scanning', on);
    if (on) showScanCount();
  }
  const showScanCount = () => setText(countEl, `Scanning… ${catalog.size} found`);

  // Rows between two far-apart boxes may never have been on the page, so walk over them first.
  async function walkBetween(a, b) {
    const sc = scroller();
    if (!sc) return;
    const view = sc.clientHeight;
    const lo = Math.max(0, Math.min(a.pos, b.pos) - view / 2);
    const hi = Math.max(a.pos, b.pos) + view / 2;
    if (hi - lo <= view) return;
    const me = (job = { stop: false });
    const startD = distanceOf(sc);
    setScanning(true);
    try {
      for (let d = lo; !me.stop && sc.isConnected; d += view * STEP_SHARE) {
        await waitIfHidden(me);
        setDistance(sc, d);
        await settle();
        harvest();
        showScanCount();
        if (d >= hi) break;
      }
    } finally {
      if (sc.isConnected) setDistance(sc, startD);
      job = null;
      setScanning(false);
    }
  }

  // Walks the whole chat from the newest message to the oldest, because only rows
  // near the screen exist in the page. Returns true when it reached the end.
  async function scanChat() {
    const me = (job = { stop: false });
    setScanning(true);
    const sc = scroller();
    const startD = sc ? distanceOf(sc) : 0;
    let reachedEnd = true;
    try {
      harvest();
      noteOldest();
      if (sc) {
        let d = 0;
        setDistance(sc, 0);
        await settle();
        for (;;) {
          await waitIfHidden(me);
          if (me.stop || !sc.isConnected) {
            reachedEnd = false;
            break;
          }
          harvest();
          noteOldest();
          showScanCount();
          if (d >= sc.scrollHeight - sc.clientHeight - 2) {
            const h = sc.scrollHeight;
            if (!await until(() => sc.scrollHeight > h + 2 || me.stop, LOAD_WAIT_MS)) break;
            if (me.stop) continue;
            await sleep(PAGE_GAP_MS);
          }
          d = Math.min(d + sc.clientHeight * STEP_SHARE, sc.scrollHeight - sc.clientHeight);
          setDistance(sc, d);
          await settle();
        }
      }
    } finally {
      if (sc?.isConnected) setDistance(sc, startD);
      job = null;
      setScanning(false);
    }
    if (reachedEnd) scanned = true;
    return reachedEnd;
  }

  async function pick(wanted) {
    const chat = threadId;
    let note = '';
    if (!scanned) {
      const reachedEnd = await scanChat();
      if (threadId !== chat) return;
      const back = oldestTs ? ` back to ${dayOf(oldestTs)}` : '';
      note = reachedEnd ? `Checked${back}` : `Stopped${back}`;
    }
    selected.clear();
    for (const it of catalog.values()) if (wanted(it)) selected.add(it.key);
    anchorKey = null;
    sync();
    if (note) toast(`${note}: ${plural(selected.size, 'share')} selected`, 5000);
    else if (!selected.size) toast('Nothing to select here');
  }

  // ---------- copy ----------

  async function writeClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through */ }
    const before = document.activeElement;
    const ta = el('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* blocked */ }
    ta.remove();
    before?.focus?.();
    return ok;
  }

  async function copyLinks() {
    const items = ordered().filter(i => selected.has(i.key));
    if (!items.length) return;
    const codes = new Set();
    const links = [];
    for (const i of items) {
      if (codes.has(i.code)) continue;
      codes.add(i.code);
      links.push(linkOf(i));
    }
    const repeats = items.length - links.length;
    const done = await writeClipboard(links.join(' - '));
    toast(done
      ? `Copied ${plural(links.length, 'link')}${repeats ? ` (${plural(repeats, 'repeat')} left out)` : ''}`
      : 'The browser blocked the clipboard');
  }

  // ---------- render ----------

  function place() {
    const html = document.documentElement;
    const box = document.querySelector('[role="textbox"][contenteditable="true"]')?.getBoundingClientRect();
    const half = bar.offsetWidth / 2 + 8;
    const x = Math.min(Math.max(box?.width ? box.left + box.width / 2 : innerWidth / 2, half), innerWidth - half);
    const y = box?.width ? innerHeight - box.top + 18 : 24;
    if (html.style.getPropertyValue('--dmbs-x') !== `${x}px`) html.style.setProperty('--dmbs-x', `${x}px`);
    if (html.style.getPropertyValue('--dmbs-y') !== `${y}px`) html.style.setProperty('--dmbs-y', `${y}px`);
  }

  function sync() {
    try {
      mountUI();
      const id = threadOf();
      if (id && id !== threadId) resetChat(id);
      for (const { button: card, item } of id ? harvest() : []) {
        const host = card.parentElement;
        let box = host.querySelector(':scope > .dmbs-check');
        if (!box) {
          box = makeBox();
          if (getComputedStyle(host).position === 'static') host.classList.add('dmbs-host');
          host.classList.add('dmbs-hover');
          host.append(box);
        }
        box.dataset.key = item.key;
        const on = selected.has(item.key);
        if (box.getAttribute('aria-checked') !== String(on)) box.setAttribute('aria-checked', String(on));
        card.classList.toggle('dmbs-selected', on);
      }
      const show = !!id && (!!job || selected.size > 0);
      document.documentElement.classList.toggle('dmbs-selecting', show);
      bar.classList.toggle('dmbs-show', show);
      toastEl.classList.toggle('dmbs-raised', show);
      place();
      if (!job) setText(countEl, `${selected.size} selected`);
    } catch (err) {
      console.warn('[DM Bulk Select]', err);
    }
  }

  let queued = false;
  function queueSync() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      sync();
    });
  }

  new MutationObserver(muts => {
    if (!threadOf() && !bar.classList.contains('dmbs-show')) return;
    for (const m of muts) {
      if (!(m.target instanceof Element) || !m.target.closest('.dmbs-ui')) {
        lastChange = performance.now();
        queueSync();
        return;
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('resize', queueSync);

  function onEscape() {
    if (!bar.classList.contains('dmbs-show')) return;
    if (job) job.stop = true;
    else clearSelection();
  }

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const t = e.target;
    if (t?.closest?.('input, textarea, [contenteditable="true"]') && (t.value || t.textContent || '').trim()) return;
    onEscape();
  }, true);

  queueSync();
})();
