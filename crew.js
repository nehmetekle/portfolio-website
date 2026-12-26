/* The crew. Plays the build on a first visit, then takes requests from the dock.
   The page in index.html is always complete: the build only hides it, then switches its real
   stylesheets on one by one. If anything throws, finish() puts the finished page back. */
(() => {
  'use strict';

  const root = document.documentElement;
  const frame = document.getElementById('frame');
  const site = document.getElementById('site');
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const clamp = (a, v, b) => Math.max(a, Math.min(b, v));
  const store = (area, key, value) => {
    try { value === null ? area.removeItem(key) : area.setItem(key, value); } catch { /* storage blocked */ }
  };
  const read = (area, key) => { try { return area.getItem(key); } catch { return null; } };

  const AGENTS = {
    lead:    { n: 1, name: 'Lead',    c: '#ffc800' },
    content: { n: 2, name: 'Content', c: '#ff86b8' },
    layout:  { n: 3, name: 'Layout',  c: '#5fc3f2' },
    type:    { n: 4, name: 'Type',    c: '#ff9152' },
    colour:  { n: 5, name: 'Colour',  c: '#4fd09a' },
    checks:  { n: 6, name: 'Checks',  c: '#b7a0ff' },
  };
  const AGENT_IDS = Object.keys(AGENTS);

  /* ─── Language ───────────────────────────── */
  // English is read from the page once, French comes from fr.js
  const EN = {
    'title': document.title,
    'dock.open': 'Ask the crew',
    'dock.close': 'Close',
    'dock.intro': 'What should change on this page?',
    'dock.built': 'Built in {n} seconds. Want something changed?',
    'ask.fr': 'Translate it into French',
    'ask.en': 'Back to English',
    'ask.night': 'Switch to night service',
    'ask.day': 'Back to day service',
    'ask.short': 'Cut it to a 30-second read',
    'ask.long': 'Bring the details back',
    'ask.xray': 'Show who built what',
    'ask.unxray': 'Hide the labels',
    'ask.replay': 'Take it apart and rebuild it',
    'say.fr': 'Translating',
    'say.en': 'Back to English',
    'say.night': 'Lights off',
    'say.day': 'Lights on',
    'say.short': 'Keeping the essentials',
    'say.long': 'Putting the details back',
    'say.xray': 'Labelling everything',
    'say.unxray': 'Labels off',
    'stat.content': 'Writes the HTML: {n} words',
    'stat.layout': 'Places everything on the grid: {n} lines of CSS',
    'stat.type': 'Sets the typeface and sizes: {n} lines of CSS',
    'stat.colour': 'Paints the lines and the signs: {n} lines of CSS',
    'stat.checks': 'Text contrast checks: {n}. Failures: {m}',
    'note.plaque': 'the name is sized to the width of its sign',
    'note.intro': 'who, where, and how to reach him',
    'note.career': 'one colour per line, three lines that meet',
    'note.skills': 'the strip maps above the doors of a train',
    'note.crew': 'the crew talks about itself',
    'note.faq': 'the same answers for visitors and search engines',
    'note.contact': 'white on enamel blue, contrast {n}:1',
  };
  const texts = $$('[data-i]', site).map(el => ({ el, key: el.dataset.i, en: el.innerHTML }));
  let lang = 'en';

  const t = (key, vars = {}) => {
    const raw = (lang === 'fr' && window.FR?.[key]) || EN[key] || '';
    return raw.replace(/\{(\w)\}/g, (_, v) => vars[v]);
  };
  const wording = (item, l) => (l === 'fr' && window.FR?.[item.key]) || item.en;

  function setLangState(l) {
    lang = l;
    root.lang = l;
    document.title = t('title');
    const btn = $('.lang');
    btn.textContent = l === 'fr' ? 'English' : 'Français';
    btn.lang = l === 'fr' ? 'en' : 'fr';
    store(localStorage, 'lang', l);
    paintDock();
  }
  function setLang(l) {
    setLangState(l);
    texts.forEach(item => { item.el.innerHTML = wording(item, l); });
  }

  /* ─── Time: every step can be sped up or stopped ── */
  class Stopped extends Error {}
  const newRun = () => ({ dead: false, speed: 1, clock: 0, undo: [] });
  const easeOut = p => 1 - (1 - p) ** 3;
  const easeInOut = p => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
  const linear = p => p;

  function tween(run, ms, step, ease = easeInOut) {
    return new Promise((resolve, reject) => {
      let done = 0, last = performance.now();
      const tick = now => {
        if (run.dead) { reject(new Stopped()); return; }
        done += Math.min(100, Math.max(0, now - last)) * run.speed;   // a hidden tab pauses, it doesn't jump
        last = now;
        const p = Math.min(1, done / ms);
        try { step(ease(p)); } catch (err) { reject(err); return; }
        p < 1 ? requestAnimationFrame(tick) : resolve();
      };
      requestAnimationFrame(tick);
    });
  }
  const wait = (run, ms) => tween(run, ms, () => {}, linear);
  const quiet = promise => { promise.catch(err => { if (!(err instanceof Stopped)) console.error(err); }); return promise; };

  /* ─── Cursors and selections ─────────────── */
  let overlay = null;
  const cursors = {};
  const selections = new Set();

  function openOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'cursors';
    overlay.setAttribute('aria-hidden', 'true');
    document.body.appendChild(overlay);
    (function follow() {
      if (!overlay) return;
      selections.forEach(s => s.place());
      requestAnimationFrame(follow);
    })();
  }
  function closeOverlay() {
    overlay?.remove();
    overlay = null;
    selections.clear();
    AGENT_IDS.forEach(id => delete cursors[id]);
  }

  function cursor(id, x = innerWidth / 2, y = innerHeight + 30) {
    if (cursors[id]) return cursors[id];
    const a = AGENTS[id];
    const el = document.createElement('div');
    el.className = 'cur';
    el.style.setProperty('--c', a.c);
    el.innerHTML = `<div><svg viewBox="0 0 22 24"><path d="M2 2l6.2 18.5 3.4-7.4 7.6-2.9z" fill="${a.c}" stroke="#0c1b33" stroke-width="1.8" stroke-linejoin="round"/></svg>
      <span class="who">${a.n} ${t('name.' + id) || a.name}<span class="say"></span></span></div>`;
    overlay.appendChild(el);

    const cur = {
      el, x, y,
      set(nx, ny) {
        cur.x = nx; cur.y = ny;
        el.style.transform = `translate(${nx}px, ${ny}px)`;
        el.classList.toggle('flip', nx > innerWidth - 190);
      },
      say(text = '') { $('.say', el).textContent = text; },
      // Move to a point, or to a spot inside an element
      async to(run, target, { ax = 0.5, ay = 0.6, ms } = {}) {
        const goal = () => {
          if (!(target instanceof Element)) return target;
          const r = target.getBoundingClientRect(), b = bounds();
          return {
            x: clamp(b.left + 8, r.left + r.width * ax, b.right - 24),
            y: clamp(b.top + 8, r.top + r.height * ay, b.bottom - 30),
          };
        };
        const from = { x: cur.x, y: cur.y }, end = goal();
        const dist = Math.hypot(end.x - from.x, end.y - from.y);
        const bend = Math.min(70, dist * 0.18);
        await tween(run, ms || clamp(260, dist * 0.95, 780), p => {
          const g = goal(), arc = Math.sin(p * Math.PI) * bend;
          cur.set(from.x + (g.x - from.x) * p + arc * 0.4, from.y + (g.y - from.y) * p - arc);
        });
      },
    };
    cur.set(x, y);
    cursors[id] = cur;
    return cur;
  }

  // Where cursors may go: the artboard while building, the window afterwards
  const bounds = () => (root.classList.contains('building')
    ? frame.getBoundingClientRect()
    : { left: 0, top: 0, right: innerWidth, bottom: innerHeight });

  function select(id, el) {
    const box = document.createElement('div');
    box.className = 'sel';
    box.style.setProperty('--c', AGENTS[id].c);
    const s = {
      place() {
        const r = el.getBoundingClientRect(), b = bounds();
        const top = clamp(b.top, r.top - 4, b.bottom), bottom = clamp(b.top, r.bottom + 4, b.bottom);
        const left = clamp(b.left, r.left - 4, b.right), right = clamp(b.left, r.right + 4, b.right);
        Object.assign(box.style, { transform: `translate(${left}px, ${top}px)`, width: `${right - left}px`, height: `${bottom - top}px`, opacity: bottom - top > 4 ? 1 : 0 });
      },
      drop() { selections.delete(s); box.remove(); },
    };
    overlay.appendChild(box);
    selections.add(s);
    s.place();
    return s;
  }

  /* ─── Moving things ──────────────────────── */
  const MOVERS = 'h1, h2, h3, h4, p, li, img, dt, dd, summary, .btn, .lang, .brand, nav a';

  // Apply a change, then slide everything near the screen from its old place to its new one
  function flip(change, { ms = 900, scale = 1, speed = 1 } = {}) {
    const items = $$(MOVERS, site).filter(el => !el.parentElement.closest(MOVERS));
    const before = new Map(items.map(el => [el, el.getBoundingClientRect()]));
    change();
    let i = 0;
    items.forEach(el => {
      const a = before.get(el), b = el.getBoundingClientRect();
      if (!b.width || b.top > innerHeight * 1.3 || b.bottom < -200) return;
      const frames = a.width
        ? [{ transform: `translate(${(a.left - b.left) / scale}px, ${(a.top - b.top) / scale}px)` }, { transform: 'none' }]
        : [{ opacity: 0 }, { opacity: 1 }];
      el.animate(frames, { duration: ms / speed, delay: Math.min(i++ * 14, 260) / speed, easing: 'cubic-bezier(0.3, 0.9, 0.25, 1)', fill: 'backwards' });
    });
  }

  // Apply a change that spreads out from a point, like paint
  async function wipe(x, y, change, ms = 950) {
    if (!document.startViewTransition || REDUCED) { change(); return; }
    const vt = document.startViewTransition(change);
    try {
      await vt.ready;
      const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: ms, easing: 'cubic-bezier(0.45, 0, 0.3, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    } catch { /* the change is applied either way */ }
    await vt.finished.catch(() => {});
  }

  /* ─── Real checks on the real page ───────── */
  const rgb = c => (c.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number);
  const lum = c => {
    const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  function backdrop(el) {
    for (; el; el = el.parentElement) {
      const c = rgb(getComputedStyle(el).backgroundColor);
      if (c.length < 4 || c[3] > 0.99) return c;
    }
    return [255, 255, 255];
  }
  function contrast(el) {
    const a = lum(rgb(getComputedStyle(el).color)), b = lum(backdrop(el));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  function audit() {
    const holders = new Set();
    const walk = document.createTreeWalker(site, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (walk.currentNode.data.trim() && !el.closest('.tag') && (el.checkVisibility?.() ?? true)) holders.add(el);
    }
    const failing = [...holders].map(el => {
      const s = getComputedStyle(el), px = parseFloat(s.fontSize);
      const need = px >= 24 || (px >= 18.66 && s.fontWeight >= 700) ? 3 : 4.5;
      return { el, need, ratio: contrast(el) };
    }).filter(r => r.ratio < r.need);

    const images = $$('img', site), controls = $$('a, button', site);
    const levels = $$('h1, h2, h3, h4', site).map(h => +h.tagName[1]);
    const anchors = $$('a[href^="#"]', site);
    const box = root.classList.contains('building') ? frame : root;
    return {
      texts: holders.size,
      failing,
      rows: [
        [images.every(i => i.alt), `${images.length} of ${images.length} images described`, 'an image has no description'],
        [levels.every((l, i) => !i || l - levels[i - 1] <= 1), `${levels.length} headings, no level skipped`, 'a heading level is skipped'],
        [controls.every(c => c.textContent.trim()), `${controls.length} links and buttons named`, 'a link or button has no name'],
        [anchors.every(a => $(a.getAttribute('href'))), `${anchors.length} in-page links land`, 'an in-page link goes nowhere'],
        [box.scrollWidth <= box.clientWidth, `nothing wider than ${box.clientWidth} px`, 'the page scrolls sideways'],
      ],
    };
  }

  /* ─── Source code, as served ─────────────── */
  const cache = {};
  const FILES = { content: 'index.html', layout: 'layout.css', type: 'type.css', colour: 'colour.css', checks: 'checks' };
  function source(id) {
    if (!cache[id]) {
      const url = id === 'content' ? location.pathname : document.getElementById(`layer-${id}`).href;
      cache[id] = fetch(url).then(r => (r.ok ? r.text() : '')).then(text => {
        if (id !== 'content') return text;
        return text.slice(text.indexOf('<header class="top"'), text.indexOf('</footer>')).replace(/^ {4}/gm, '');
      }).catch(() => '');
    }
    return cache[id];
  }
  const lines = text => text.split('\n').length;
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  function paint(line) {
    const s = esc(line);
    if (/^(pass|✓)/.test(s)) return `<i class="ok">${s}</i>`;
    if (/^(fail|-)/.test(s)) return `<i class="bad">${s}</i>`;
    if (/^\+/.test(s)) return `<i class="ok">${s}</i>`;
    if (/^\s*(\/\*|&lt;!--)/.test(s)) return `<i class="c">${s}</i>`;
    if (/&lt;/.test(s)) return s.replace(/(&lt;\/?)([\w-]+)/g, '$1<i class="k">$2</i>');
    const rule = s.match(/^(\s*[\w-]+)(:\s)(.+)$/);
    if (rule) return `<i class="k">${rule[1]}</i>${rule[2]}<i class="v">${rule[3]}</i>`;
    return s;
  }

  /* ─── The studio around the artboard ─────── */
  let studio = null, scale = 1, map = null, current = null;
  const front = { id: null };

  function openStudio() {
    studio = document.createElement('section');
    studio.className = 'studio';
    studio.setAttribute('aria-label', 'Animation: six agents build this site');
    studio.innerHTML = `
      <div class="st-bar">
        <strong>paulnehmetekle.com</strong><span class="st-time">0 s</span>
        <button class="st-gap" type="button" data-st="speed" aria-pressed="false">2× speed</button>
        <button type="button" data-st="skip">Skip to the site</button>
      </div>
      <div class="st-side">
        <ol class="st-log"></ol>
        <div class="st-ed"><div class="st-tabs"></div><pre class="st-code"></pre></div>
      </div>
      <div class="st-map" aria-hidden="true"></div>`;
    document.body.appendChild(studio);
    studio.addEventListener('click', e => {
      const act = e.target.closest('[data-st]')?.dataset.st;
      if (act === 'skip') finish();
      if (act === 'speed') {
        current.speed = current.speed === 1 ? 2 : 1;
        e.target.setAttribute('aria-pressed', String(current.speed === 2));
      }
    });
    arrange();
  }

  function arrange() {
    if (!studio) return;
    const vw = innerWidth, vh = innerHeight, small = vw < 860;
    const bar = 52, pad = small ? 12 : 24, mapH = small ? 72 : 150;
    const sideW = small ? vw - pad * 2 : clamp(310, vw * 0.27, 430);
    const sideH = small ? clamp(120, vh * 0.24, 210) : vh - bar - mapH - 12;
    const aw = small ? vw - pad * 2 : vw - sideW - pad * 3;
    const ah = small ? vh - bar - mapH - sideH - pad * 2 : vh - bar - mapH - 62;
    scale = Math.min(aw / vw, ah / vh);
    const x = pad + (aw - vw * scale) / 2, y = bar + (small ? (ah - vh * scale) / 2 : 0);
    frame.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    Object.assign($('.st-side', studio).style, small
      ? { left: `${pad}px`, width: `${sideW}px`, bottom: `${mapH + 6}px`, height: `${sideH}px` }
      : { right: `${pad}px`, width: `${sideW}px`, top: `${bar}px`, height: `${sideH}px` });
    $('.st-map', studio).style.height = `${mapH}px`;
    map = drawMap(vw, mapH, small, map?.progress);
  }

  function log(id, text) {
    const li = document.createElement('li');
    li.style.setProperty('--c', AGENTS[id].c);
    li.innerHTML = `<b>${AGENTS[id].n}</b><span></span>`;
    li.lastChild.textContent = text;
    $('.st-log', studio).appendChild(li);
  }

  async function stream(run, id, text, ms) {
    const tabs = $('.st-tabs', studio), code = $('.st-code', studio);
    let tab = $(`[data-f="${id}"]`, tabs);
    if (!tab) {
      tab = document.createElement('span');
      tab.dataset.f = id;
      tab.textContent = FILES[id];
      tab.style.setProperty('--c', AGENTS[id].c);
      tabs.appendChild(tab);
    }
    front.id = id;
    [...tabs.children].forEach(s => s.classList.toggle('on', s === tab));
    // Keep the open tab in view on a narrow editor
    while (tabs.scrollWidth > tabs.clientWidth && tabs.children.length > 1 && tabs.firstChild !== tab) tabs.firstChild.remove();
    let shown = -1;
    await tween(run, ms, p => {
      const n = Math.floor(text.length * p);
      if (front.id !== id || n === shown) return;
      shown = n;
      const room = Math.max(3, Math.floor((code.clientHeight - 24) / (parseFloat(getComputedStyle(code).lineHeight) || 20)));
      code.innerHTML = text.slice(0, n).split('\n').slice(-room).map(paint).join('\n');
    }, linear);
  }

  /* The route map: six lines leave the brief together and meet again before going live */
  function drawMap(w, h, small, progress = {}) {
    const NS = 'http://www.w3.org/2000/svg';
    const make = (tag, attrs, parent) => {
      const el = document.createElementNS(NS, tag);
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      parent.appendChild(el);
      return el;
    };
    const host = $('.st-map', studio);
    host.textContent = '';
    const svg = make('svg', { viewBox: `0 0 ${w} ${h}` }, host);
    const gap = small ? 9.5 : 21, y0 = small ? 12 : 24, thick = small ? 4 : 6, r = small ? 6 : 10;
    const x0 = small ? 18 : 40, x1 = w - (small ? 18 : 60);
    const split = w * (small ? 0.12 : 0.1), join = w * (small ? 0.88 : 0.86), step = small ? 5 : 13;
    const out = {};

    [...AGENT_IDS].reverse().forEach(id => {
      const lane = AGENTS[id].n - 1, y = y0 + lane * gap, drop = y - y0;
      const xs = split + (5 - lane) * step, xe = join - (5 - lane) * step;
      const d = lane ? `M${x0} ${y0}H${xs}L${xs + drop} ${y}H${xe - drop}L${xe} ${y0}H${x1}` : `M${x0} ${y0}H${x1}`;
      const line = { fill: 'none', 'stroke-width': thick, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
      make('path', { ...line, d, stroke: '#0b1730', 'stroke-width': thick + 5 }, svg);
      make('path', { ...line, d, stroke: '#2a3d66' }, svg);
      const done = make('path', { ...line, d, stroke: AGENTS[id].c }, svg);
      const total = done.getTotalLength();
      done.setAttribute('stroke-dasharray', `${total} ${total + 20}`);
      if (!small && lane) make('text', { x: xs + drop + 18, y: y - 7 }, svg).textContent = AGENTS[id].name;
      const start = lane ? xs - x0 + drop * Math.SQRT2 : split - x0;
      const run = lane ? xe - xs - drop * 2 : join - split;
      out[id] = { done, total, at: q => (q === 'live' ? 1 : (start + run * q) / total) };
    });
    const ends = [[x0, 'Brief'], [x1, 'Live']].map(([x, label]) => {
      const dot = make('circle', { cx: x, cy: y0, r, fill: '#0b1730', stroke: '#fff', 'stroke-width': small ? 3 : 4 }, svg);
      if (!small) make('text', { x, y: y0 + 28, 'text-anchor': 'middle' }, svg).textContent = label;
      return dot;
    });
    AGENT_IDS.forEach(id => {
      const g = make('g', { class: 'train' }, svg);
      make('circle', { r: r + 1, fill: AGENTS[id].c, stroke: '#0b1730', 'stroke-width': 2 }, g);
      if (!small) make('text', { y: 4.3 }, g).textContent = AGENTS[id].n;
      out[id].train = g;
    });

    const m = {
      progress,
      at: (id, q) => out[id].at(q),
      set(id, p) {
        progress[id] = p;
        const { done, total, train } = out[id];
        const at = done.getPointAtLength(total * p);
        done.setAttribute('stroke-dashoffset', total * (1 - p));
        done.setAttribute('opacity', p > 0.001 ? 1 : 0);
        train.setAttribute('transform', `translate(${at.x} ${at.y})`);
        train.setAttribute('opacity', p > 0.001 && p < 0.999 ? 1 : 0);
        if (id === 'lead') ends[1].setAttribute('fill', p > 0.999 ? '#ffc800' : '#0b1730');
      },
    };
    AGENT_IDS.forEach(id => m.set(id, progress[id] || 0));
    return m;
  }
  // `q` runs from 0 to 1 along the agent's own lane; 'live' is the end of the line
  const ride = (run, id, q, ms) => {
    const from = map.progress[id] || 0, to = map.at(id, q);
    return quiet(tween(run, ms, p => map.set(id, from + (to - from) * p)));
  };

  /* ─── The build, step by step ────────────── */
  const pan = (run, to, ms) => {
    const from = frame.scrollTop;
    return tween(run, ms, p => { frame.scrollTop = from + (to - from) * p; });
  };
  const offset = el => frame.scrollTop + (el.getBoundingClientRect().top - frame.getBoundingClientRect().top) / scale;

  const SMALL = () => innerWidth < 860;
  const seat = id => {
    const b = frame.getBoundingClientRect(), i = AGENTS[id].n - 1;
    return { x: b.left + b.width * (0.02 + i * 0.165), y: b.bottom + (SMALL() ? -40 : 16) };
  };
  const park = (run, id, ms) => {
    const c = cursor(id);
    c.say();
    c.el.classList.toggle('idle', SMALL());
    return quiet(c.to(run, seat(id), { ms }));
  };
  const wake = id => { const c = cursor(id); c.el.classList.remove('idle'); return c; };

  async function brief(run) {
    const el = document.createElement('div');
    el.className = 'st-brief';
    el.innerHTML = `<div>
      <p class="ask" aria-hidden="true"><span></span><i></i><span class="rest"></span></p>
      <div class="go"><button type="button" data-go>Start the build</button><button type="button" class="quiet" data-st="skip">Skip to the finished site</button></div>
      <small>About 25 seconds. The agents follow a script; the code and the checks are real.</small></div>`;
    studio.appendChild(el);
    const text = 'Build a portfolio for Paul Nehme Tekle, software engineer in Paris. Make it read like a métro map.';
    const start = $('[data-go]', el);
    let go = false;
    start.addEventListener('click', () => { go = true; });
    await tween(run, 1900, p => {
      const n = go ? text.length : Math.floor(text.length * p), [shown, rest] = $$('.ask span', el);
      shown.textContent = text.slice(0, n);
      rest.textContent = text.slice(n);
    }, linear);
    if (!go) {
      start.classList.add('auto');
      start.style.setProperty('--auto', '4s');
      for (let i = 0; i < 80 && !go; i++) await wait(run, 50);
    }
    el.classList.add('gone');
  }

  async function plan(run) {
    root.classList.add('staged');
    frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
    openOverlay();
    log('lead', 'Brief received. Five jobs, five agents.');
    ride(run, 'lead', 0, 900);
    await wait(run, 350);
    for (const id of AGENT_IDS) {
      cursor(id, seat(id).x + 60, innerHeight + 40);
      park(run, id, 650);
      if (id !== 'lead') ride(run, id, 0, 700);
      await wait(run, 90);
    }
    await wait(run, 600);
    log('lead', 'Content goes first. Nothing ships until Checks says so.');
    await wait(run, 500);
  }

  async function write(run) {
    const me = wake('content'), html = await source('content');
    const blocks = $$('[data-b]', site);
    log('content', 'Writing the page in plain HTML.');
    quiet(stream(run, 'content', html, 4900));
    ride(run, 'content', 1, 4900);

    // The opening is typed out, the rest arrives block by block
    const typed = ['name', 'role', 'lead'].map(id => {
      const el = document.getElementById(id), full = el.innerHTML, text = el.textContent;
      run.undo.push(() => { el.innerHTML = full; });
      el.textContent = '';
      return { el, full, text };
    });
    const [head, hero, ...rest] = blocks;
    head.classList.add('in');
    hero.classList.add('in');
    for (const { el, full, text } of typed) {
      el.textContent = '\u00a0';
      const box = select('content', el);
      await me.to(run, el, { ax: 0.04, ay: 0.7, ms: 240 });
      await tween(run, clamp(320, text.length * 7, 900), p => {
        el.textContent = text.slice(0, Math.max(1, Math.round(text.length * p)));
        const r = el.getBoundingClientRect();
        me.set(Math.min(r.left + (r.width * p) * 0.9 + 6, bounds().right - 24), r.bottom - 4);
      }, linear);
      el.innerHTML = full;
      box.drop();
    }
    for (const el of rest) {
      el.classList.add('in');
      const max = frame.scrollHeight - frame.clientHeight;
      const box = select('content', el);
      await Promise.all([pan(run, clamp(0, offset(el) - frame.clientHeight * 0.45, max), 90), me.to(run, el, { ax: 0.3, ay: 0.5, ms: 90 })]);
      box.drop();
    }
    log('content', `${words()} words in place. Not pretty yet.`);
    park(run, 'content');
    await pan(run, 0, 700);
  }

  async function layout(run) {
    const me = wake('layout'), css = await source('layout');
    log('layout', 'Putting it on a grid.');
    ride(run, 'layout', 1, 2300);
    quiet(stream(run, 'layout', css, 2300));
    const b = frame.getBoundingClientRect();
    const guides = document.createElement('div');
    guides.className = 'guides';
    guides.innerHTML = '<i></i>'.repeat(12);
    const wrap = Math.min(1180, innerWidth * 0.9) * scale;
    Object.assign(guides.style, { left: `${b.left + (b.width - wrap) / 2}px`, top: `${b.top}px`, width: `${wrap}px`, height: `${b.height}px` });
    run.undo.push(() => guides.remove());
    overlay.prepend(guides);
    await me.to(run, $('.photo'), { ax: 0.2, ay: 0.2 });
    flip(() => { root.classList.remove('raw'); setLayer('layout', true); frame.scrollTop = 0; }, { ms: 1000, scale, speed: run.speed });
    await me.to(run, $('.photo'), { ax: 0.5, ay: 0.5, ms: 800 });
    await wait(run, 700);
    guides.remove();
    park(run, 'layout');
    log('layout', `layout.css is on: ${lines(css)} lines.`);
  }

  async function type(run) {
    const me = wake('type'), css = await source('type');
    log('type', 'One typeface: Bricolage Grotesque.');
    ride(run, 'type', 1, 1700);
    quiet(stream(run, 'type', css, 1700));
    const name = $('#name');
    const box = select('type', name);
    await me.to(run, name, { ax: 0.35, ay: 0.7 });
    me.say('Fill the sign');
    flip(() => setLayer('type', true), { ms: 700, scale, speed: run.speed });
    await wait(run, 1000);
    box.drop();
    park(run, 'type');
  }

  async function colour(run) {
    const me = wake('colour'), css = await source('colour');
    log('colour', 'White tile, enamel blue, a colour for each line.');
    ride(run, 'colour', 0.85, 1900);
    quiet(stream(run, 'colour', css, 1900));
    await me.to(run, $('.plaque'), { ax: 0.55, ay: 0.75 });
    await wait(run, 250);
    if (run.dead) throw new Stopped();
    await wipe(me.x, me.y, () => {
      if (run.dead) return;   // skipped while the browser was preparing the transition
      root.dataset.draft = '';
      setLayer('colour', true);
    }, 1000 / run.speed);
    if (run.dead) throw new Stopped();
    park(run, 'colour');
    await wait(run, 350);
  }

  async function checks(run) {
    const me = wake('checks');
    log('checks', 'Reading the whole page.');
    let report = audit();
    const rows = report.rows.map(([ok, good, bad]) => (ok ? `pass  ${good}` : `fail  ${bad}`));
    const worst = [...report.failing].sort((a, b) => a.ratio - b.ratio)[0];
    const verdict = r => (r.failing.length
      ? `fail  ${r.failing.length} of ${r.texts} texts too faint`
      : `pass  ${r.texts} of ${r.texts} texts readable`);
    quiet(stream(run, 'checks', [...rows, verdict(report)].join('\n') + '\n', 3300));
    ride(run, 'checks', 0.7, 3300);

    // One pass from top to bottom, with a line across the page
    const scan = document.createElement('div');
    scan.className = 'scan';
    run.undo.push(() => scan.remove());
    overlay.appendChild(scan);
    const max = frame.scrollHeight - frame.clientHeight;
    await tween(run, 3300, p => {
      frame.scrollTop = max * p;
      const b = frame.getBoundingClientRect(), y = b.top + b.height * (0.15 + 0.7 * p);
      Object.assign(scan.style, { left: `${b.left}px`, top: `${y}px`, width: `${b.width}px` });
      me.set(b.left + b.width * 0.72, y - 4);
    });
    scan.remove();
    const el = $('#cta');
    // On a phone the button sits below the first screen, so bring it into view
    await pan(run, clamp(0, offset(el) - frame.clientHeight * 0.68, max), 750);

    if (worst) {
      const was = contrast(el).toFixed(1);
      const box = select('checks', el);
      await me.to(run, el, { ax: 0.75, ay: 0.8 });
      me.say(`${was}:1, needs 4.5:1`);
      log('checks', `Rejected. White on this blue is ${was}:1 and needs 4.5:1.`);
      await wait(run, 1300);
      log('colour', 'Fair. Using the blue from the sign.');
      await wake('colour').to(run, el, { ax: 0.12, ay: 0.95 });
      const now = getComputedStyle(root).getPropertyValue('--action').trim();
      delete root.dataset.draft;
      const fixed = getComputedStyle(root).getPropertyValue('--action').trim();
      quiet(stream(run, 'colour', `- --action: ${now};\n+ --action: ${fixed};\n`, 500));
      ride(run, 'colour', 1, 700);
      me.say(`${contrast(el).toFixed(1)}:1`);
      await wait(run, 900);
      report = audit();
      quiet(stream(run, 'checks', [...rows, verdict(report)].join('\n') + '\n', 400));
      box.drop();
      park(run, 'colour');
    }
    park(run, 'checks');
    ride(run, 'checks', 1, 700);
    log('checks', report.failing.length ? `${report.failing.length} texts still too faint.` : `All ${report.texts} texts pass. Approved.`);
    await wait(run, 700);
  }

  async function ship(run) {
    log('lead', 'Merging. Going live.');
    if (frame.scrollTop) quiet(pan(run, 0, 600));
    ride(run, 'lead', 'live', 900);
    AGENT_IDS.slice(1).forEach(id => ride(run, id, 'live', 900));
    await wait(run, 1000);
    studio.classList.add('leaving');
    AGENT_IDS.forEach((id, i) => {
      quiet(wake(id).to(run, { x: innerWidth - 110 + i * 8, y: innerHeight - 40 }, { ms: 900 }));
    });
    const from = frame.style.transform;
    const grow = frame.animate([{ transform: from }, { transform: 'translate(0px, 0px) scale(1)' }],
      { duration: 1100 / run.speed, easing: 'cubic-bezier(0.65, 0, 0.2, 1)', fill: 'forwards' });
    run.undo.push(() => grow.cancel());
    await wait(run, 1120);
  }

  const setLayer = (id, on) => { document.getElementById(`layer-${id}`).media = on ? 'all' : 'not all'; };
  const layersReady = run => tween(run, 60, () => {}).then(async () => {
    for (let i = 0; i < 60; i++) {
      if (['layout', 'type', 'colour'].every(id => document.getElementById(`layer-${id}`).sheet)) return;
      await wait(run, 50);
    }
  });

  async function build({ withBrief }) {
    const run = current = newRun();
    dock?.panel(false);
    root.classList.add('building', 'raw');
    root.classList.remove('short', 'staged');
    if (root.classList.contains('xray')) xray(false);
    setLayers(false);
    $$('.in', site).forEach(el => el.classList.remove('in'));
    frame.inert = true;
    scrollTo(0, 0);
    openStudio();
    frame.scrollTop = 0;
    source('content'); source('layout'); source('type'); source('colour');
    try {
      if (withBrief) await brief(run);
      quiet(tween(run, 3e5, p => {
        run.clock = p * 300;
        if (studio) $('.st-time', studio).textContent = `${Math.floor(run.clock)} s`;
      }, linear));
      await layersReady(run);
      await plan(run);
      await write(run);
      await layout(run);
      await type(run);
      await colour(run);
      await checks(run);
      await ship(run);
    } catch (err) {
      if (!run.dead) console.error('Build stopped early, showing the finished page.', err);
    }
    if (!run.dead) finish(Math.round(run.clock));
  }

  // Safe to call at any point: puts the finished page in place
  function finish(seconds) {
    if (!current || current.dead) return;
    current.dead = true;
    root.classList.remove('building', 'raw', 'staged');
    delete root.dataset.draft;
    setLayers(true);
    current.undo.forEach(fn => fn());
    site.getAnimations({ subtree: true }).forEach(a => { if (!(a instanceof CSSAnimation) && !(a instanceof CSSTransition)) a.cancel(); });
    frame.scrollTop = 0;
    frame.style.transform = '';
    frame.inert = false;
    studio?.remove();
    studio = map = null;
    closeOverlay();
    store(sessionStorage, 'built', '1');
    scrollTo(0, 0);
    if (document.activeElement === document.body || !document.activeElement) $('#main').focus({ preventScroll: true });
    settle();
    if (seconds) dock.hello(seconds);
  }

  /* ─── Requests on the finished page ──────── */
  let dock = null;
  const isNight = () => root.dataset.theme === 'night';
  const REQUESTS = [
    { id: 'fr',     who: 'content', label: () => (lang === 'fr' ? 'en' : 'fr') },
    { id: 'night',  who: 'colour',  label: () => (isNight() ? 'day' : 'night') },
    { id: 'short',  who: 'lead',    label: () => (root.classList.contains('short') ? 'long' : 'short') },
    { id: 'xray',   who: 'checks',  label: () => (root.classList.contains('xray') ? 'unxray' : 'xray') },
    { id: 'replay', who: 'layout',  label: () => 'replay' },
  ];

  function openDock() {
    const el = document.createElement('div');
    el.className = 'dock';
    el.innerHTML = `
      <div class="dock-panel" id="dock-panel" hidden><p></p>${REQUESTS.map(r => `<button type="button" data-ask="${r.id}" style="--c:${AGENTS[r.who].c}"><b>${AGENTS[r.who].n}</b><span></span></button>`).join('')}</div>
      <p class="dock-note" role="status" hidden></p>
      <button class="dock-btn" type="button" aria-expanded="false" aria-controls="dock-panel"><i aria-hidden="true">${AGENT_IDS.map(id => `<b style="--c:${AGENTS[id].c}"></b>`).join('')}</i><span></span></button>`;
    document.body.appendChild(el);
    const btn = $('.dock-btn', el), panel = $('.dock-panel', el);
    dock = {
      el, btn,
      panel(open) {
        panel.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
        $('.dock-note', el).hidden = true;
        paintDock();
      },
      hello(n) {
        const note = $('.dock-note', el);
        note.textContent = t('dock.built', { n });
        note.hidden = false;
        setTimeout(() => { note.hidden = true; }, 9000);
      },
    };
    btn.addEventListener('click', () => dock.panel(panel.hidden));
    paintDock();
  }
  function paintDock() {
    if (!dock) return;
    const open = dock.btn.getAttribute('aria-expanded') === 'true';
    $('span', dock.btn).textContent = t(open ? 'dock.close' : 'dock.open');
    $('.dock-panel p', dock.el).textContent = t('dock.intro');
    REQUESTS.forEach(r => { $(`[data-ask="${r.id}"] span`, dock.el).textContent = t(`ask.${r.label()}`); });
    const inPage = $('.crew [data-ask="xray"]');
    if (inPage) inPage.textContent = t(root.classList.contains('xray') ? 'ask.unxray' : 'ask.xray');
  }

  // Labels sit in their own boxes, so the page itself doesn't move
  function xray(on) {
    root.classList.toggle('xray', on);
    $$('.tag', site).forEach(el => el.remove());
    if (!on) return;
    const base = site.getBoundingClientRect();
    if (getComputedStyle(site).position === 'static') site.style.position = 'relative';
    $$('[data-by]', site).forEach(el => {
      const r = el.getBoundingClientRect();
      if (!r.height) return;
      const id = el.dataset.by, tag = document.createElement('div');
      // Full-width sections are labelled inside; smaller blocks get a margin and a label above
      const inset = r.width < base.width - 20, m = inset ? 9 : -2;
      tag.className = inset ? 'tag out' : 'tag';
      tag.style.cssText = `--c:${AGENTS[id].c};left:${r.left - base.left - m}px;top:${r.top - base.top - m}px;width:${r.width + m * 2}px;height:${r.height + m * 2}px`;
      tag.innerHTML = '<span><strong></strong> </span>';
      $('strong', tag).textContent = `${AGENTS[id].n} ${t('name.' + id) || AGENTS[id].name}:`;
      tag.firstChild.append(t(el.dataset.note, { n: contrast(el).toFixed(1) }));
      site.appendChild(tag);
    });
  }

  const inView = el => { const r = el.getBoundingClientRect(); return r.height && r.bottom > 0 && r.top < innerHeight; };
  let busy = false;

  async function ask(id, from) {
    if (busy || root.classList.contains('building')) return;
    if (id === 'replay') { build({ withBrief: false }); return; }
    const request = REQUESTS.find(r => r.id === id), label = request.label();
    const small = innerWidth < 640;
    const apply = {
      fr: () => setLang(label),
      night: () => { isNight() ? delete root.dataset.theme : (root.dataset.theme = 'night'); store(localStorage, 'theme', isNight() ? 'night' : 'day'); },
      short: () => root.classList.toggle('short'),
      xray: () => xray(label === 'xray'),
    }[id];
    const after = () => { if (id !== 'xray' && root.classList.contains('xray')) xray(true); settle(); paintDock(); };

    if (REDUCED) { apply(); after(); return; }
    busy = true;
    dock.el.setAttribute('aria-busy', 'true');
    if (small) dock.panel(false);
    const run = newRun(), r = (from || dock.btn).getBoundingClientRect();
    openOverlay();
    const me = cursor(request.who, r.left + r.width / 2, r.top + r.height / 2);
    try {
      me.say(t(`say.${label}`));
      if (id === 'fr') await translate(run, me, label);
      if (id === 'night') {
        await me.to(run, { x: innerWidth * 0.42, y: innerHeight * 0.45 });
        await wipe(me.x, me.y, apply, 900);
      }
      if (id === 'short') {
        await me.to(run, { x: innerWidth * 0.4, y: innerHeight * 0.4 });
        // Keep whatever the visitor is reading in place while the rest folds away
        const anchor = $$('h1, h2, h3', site).find(h => inView(h) && !h.closest('.more'));
        const y = anchor?.getBoundingClientRect().top;
        flip(() => { apply(); if (anchor) scrollBy({ top: anchor.getBoundingClientRect().top - y, behavior: 'instant' }); }, { ms: 750 });
        await wait(run, 800);
      }
      if (id === 'xray') {
        await me.to(run, { x: innerWidth * 0.4, y: innerHeight * 0.35 });
        apply();
        await wait(run, 700);
      }
    } catch (err) {
      console.error(err);
      apply();
    }
    after();
    me.say();
    me.el.style.opacity = 0;
    setTimeout(() => { closeOverlay(); busy = false; dock.el.removeAttribute('aria-busy'); }, 260);
  }

  // Off-screen text changes at once; what you can see changes line by line behind the cursor
  async function translate(run, me, l) {
    setLangState(l);
    const seen = texts.filter(i => inView(i.el) && !i.el.closest('.top'));
    texts.filter(i => !seen.includes(i)).forEach(i => { i.el.innerHTML = wording(i, l); });
    seen.sort((a, b) => a.el.getBoundingClientRect().top - b.el.getBoundingClientRect().top);
    for (const item of seen) {
      await me.to(run, item.el, { ax: 0.12, ay: 0.7, ms: clamp(60, 1500 / seen.length, 190) });
      item.el.innerHTML = wording(item, l);
      item.el.animate([{ boxShadow: 'inset 0 0 0 200px rgba(255,134,184,0.5)' }, { boxShadow: 'inset 0 0 0 200px rgba(255,134,184,0)' }], { duration: 700 });
    }
    await wait(run, 250);
  }

  /* ─── Numbers in the crew list ───────────── */
  const words = () => {
    let n = 0;
    const walk = document.createTreeWalker(site, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      if (!walk.currentNode.parentElement.closest('.tag, [data-stat]')) n += walk.currentNode.data.split(/\s+/).filter(Boolean).length;
    }
    return n;
  };
  async function settle() {
    const put = (id, vars) => { const el = $(`[data-stat="${id}"]`); if (el) el.textContent = t(`stat.${id}`, vars); };
    const count = await Promise.all(['layout', 'type', 'colour'].map(id => source(id).then(lines)));
    put('content', { n: words() });
    if (count.every(n => n > 1)) ['layout', 'type', 'colour'].forEach((id, i) => put(id, { n: count[i] }));
    if (!root.classList.contains('building')) { const a = audit(); put('checks', { n: a.texts, m: a.failing.length }); }
  }

  /* ─── Start ──────────────────────────────── */
  window.CREW = true;
  openDock();
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-ask]');
    if (btn) ask(btn.dataset.ask, btn);
    if (e.target.closest('.skip-link')) finish();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (root.classList.contains('building')) finish();
    else if (dock.btn.getAttribute('aria-expanded') === 'true') { dock.panel(false); dock.btn.focus(); }
  });
  let resizing;
  addEventListener('resize', () => {
    arrange();
    clearTimeout(resizing);
    resizing = setTimeout(() => { if (root.classList.contains('xray')) xray(true); }, 150);
  });

  if (read(localStorage, 'lang') === 'fr') setLang('fr');
  if (root.classList.contains('building')) build({ withBrief: true });
  else settle();
})();
