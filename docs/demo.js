// The demo chat. It behaves like extension/content.js, but on made-up messages: only the shares
// near the visible part count as "on the page", so All, Mine and Theirs walk up the chat first.
(() => {
  'use strict';
  const STEP_MS = 260;    // one step of the walk
  const STEP_SHARE = 0.7; // part of the visible height to move on each step
  const NS = 'http://www.w3.org/2000/svg';
  const demo = document.getElementById('demo');
  const dock = document.getElementById('dock');
  const sc = document.getElementById('scroller');
  const slip = document.getElementById('slip');
  const slipTitle = document.getElementById('slip-title');
  const shares = [...demo.querySelectorAll('.item')]; // oldest first
  const isMine = s => s.parentElement.classList.contains('out');

  const found = new Set(); // shares the walk has seen
  const selected = new Set();
  let anchor = null;
  let scanned = false;
  let job = null; // the running walk: { stop }
  let toastTimer = 0;

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function button(act, label, title, cls) {
    const b = el('button', cls, label);
    b.type = 'button';
    b.dataset.act = act;
    b.title = title;
    return b;
  }

  const bar = el('div', 'bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Selected shares');
  const count = el('span', 'count');
  const stopBtn = button('stop', 'Stop', 'Stop and keep what was found (Esc)', 'stop');
  bar.append(
    count,
    el('span', 'sep idle'),
    button('all', 'All', 'Select every reel and post in this chat', 'idle'),
    button('mine', 'Mine', 'Select only what you sent', 'idle'),
    button('theirs', 'Theirs', 'Select only what you received', 'idle'),
    button('clear', 'Clear', 'Clear the selection (Esc)', 'idle'),
    el('span', 'sep idle'),
    button('copy', 'Copy links', 'Copy the selected links in one line', 'primary idle'),
    stopBtn,
  );
  const toastEl = el('div', 'toast');
  toastEl.setAttribute('role', 'status');
  dock.append(bar, toastEl);

  bar.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (e.detail) b.blur();
    const act = b.dataset.act;
    if (act === 'stop') {
      if (job) job.stop = true;
      return;
    }
    if (job) return;
    ({
      all: () => pick(() => true, b, !e.detail),
      mine: () => pick(isMine, b, !e.detail),
      theirs: () => pick(s => !isMine(s), b, !e.detail),
      clear: clearSelection,
      copy: copyLinks,
    })[act]();
  });

  function toast(msg, ms = 3200) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  for (const share of shares) {
    const b = el('button', 'check');
    b.type = 'button';
    b.setAttribute('role', 'checkbox');
    b.setAttribute('aria-label', `Select ${share.querySelector('figcaption').textContent}`);
    b.title = 'Select (Shift+click selects a range)';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M6.5 12.5l3.6 3.6 7.4-7.6');
    svg.append(path);
    b.append(svg);
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => onBox(share, e.shiftKey));
    share.append(b);
  }

  function onBox(share, shift) {
    if (job) return;
    const turnOn = !selected.has(share);
    const from = shift && anchor ? shares.indexOf(anchor) : -1;
    const to = shares.indexOf(share);
    const range = from >= 0 ? shares.slice(Math.min(from, to), Math.max(from, to) + 1) : [share];
    for (const s of range) turnOn ? selected.add(s) : selected.delete(s);
    anchor = share;
    sync();
  }

  function clearSelection() {
    selected.clear();
    anchor = null;
    sync();
  }

  function harvest() {
    const view = sc.getBoundingClientRect();
    for (const s of shares) {
      const r = s.getBoundingClientRect();
      if (r.bottom > view.top - 60 && r.top < view.bottom + 60) found.add(s);
    }
    count.textContent = `Scanning… ${found.size} found`;
  }

  // Walks from the newest message to the oldest. Returns true when it reached the end.
  async function scanChat() {
    const me = (job = { stop: false });
    const start = sc.scrollTop;
    found.clear();
    bar.classList.add('scanning');
    let reachedEnd = true;
    const end = sc.scrollHeight - sc.clientHeight;
    for (let d = 0; ; d = Math.min(d + sc.clientHeight * STEP_SHARE, end)) {
      sc.scrollTop = -d;
      harvest();
      await sleep(STEP_MS);
      if (me.stop) {
        reachedEnd = false;
        break;
      }
      if (d >= end - 2) break;
    }
    sc.scrollTop = start;
    job = null;
    bar.classList.remove('scanning');
    scanned = reachedEnd;
    return reachedEnd;
  }

  async function pick(wanted, from, byKeyboard) {
    let note = '';
    if (!scanned) {
      const walk = scanChat();
      if (byKeyboard) stopBtn.focus();
      const reachedEnd = await walk;
      const oldest = Math.min(...[...found].map(s => Number(s.dataset.ts)));
      const day = new Date(oldest).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      note = `${reachedEnd ? 'Checked' : 'Stopped'} back to ${day}`;
    }
    selected.clear();
    for (const s of found) if (wanted(s)) selected.add(s);
    anchor = null;
    sync();
    if (byKeyboard) from.focus();
    if (note) toast(`${note}: ${plural(selected.size, 'share')} selected`, 5000);
  }

  async function writeClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    const before = document.activeElement;
    const ta = el('textarea', 'off');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* blocked */ }
    ta.remove();
    before?.focus?.();
    return ok;
  }

  async function copyLinks() {
    const items = shares.filter(s => selected.has(s));
    if (!items.length) return;
    const links = [...new Set(items.map(s => `https://www.instagram.com/${s.dataset.kind}/${s.dataset.code}/`))];
    const repeats = items.length - links.length;
    const text = links.join(' - ');
    const ok = await writeClipboard(text);
    toast(ok
      ? `Copied ${plural(links.length, 'link')}${repeats ? ` (${plural(repeats, 'repeat')} left out)` : ''}`
      : 'The browser blocked the clipboard');
    if (ok) print(text);
  }

  function print(text) {
    slipTitle.textContent = 'On your clipboard';
    slip.textContent = text;
    slip.scrollTop = 0;
    slip.classList.remove('printed');
    void slip.offsetWidth; // restart the animation
    slip.classList.add('printed');
  }

  function sync() {
    for (const s of shares) {
      const on = selected.has(s);
      s.querySelector('.check').setAttribute('aria-checked', String(on));
      s.classList.toggle('picked', on);
    }
    const show = !!job || selected.size > 0;
    demo.classList.toggle('selecting', show);
    bar.classList.toggle('show', show);
    toastEl.classList.toggle('raised', show);
    if (!job) count.textContent = `${selected.size} selected`;
  }

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !bar.classList.contains('show')) return;
    if (job) job.stop = true;
    else clearSelection();
  });

  // Start with one tick, so the bar is in view.
  selected.add(shares.at(-1));
  anchor = shares.at(-1);
  sync();
})();
