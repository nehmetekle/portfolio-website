/* ════════════════════════════════════════
   PNT.OS agents — after the login, six robots build the real desktop:
   sky, city, menu bar, icons, widgets, and Byte last.
   Runs once per session. Type `agents` in the terminal to see it again.
   world.js calls AGENTS.build(done); finish() always leaves a complete desktop,
   whether the build ends, is skipped, or something goes wrong.
════════════════════════════════════════ */
const AGENTS = (() => {
  const body = document.body;
  const desktop = document.getElementById('desktop');
  const isSmall = () => window.matchMedia('(max-width: 720px)').matches;
  const $ = (s, el = document) => el.querySelector(s);
  const clamp = (a, v, b) => Math.max(a, Math.min(b, v));

  const again = sessionStorage.getItem('pnt-rebuild') === '1';
  sessionStorage.removeItem('pnt-rebuild');
  // Right after an update a browser can briefly mix old and new files. Without all the parts
  // below there is no build, just the normal desktop.
  const complete = Boolean(SKYLINE.construct && SKYLINE.tower && LIFE.updateWidgets && LIFE.SPRITE && FRIENDS.BUG_SVG);
  const willBuild = complete && !FX.reduceMotion && !location.hash && (again || !sessionStorage.getItem('pnt-logged-in'));

  // What is up so far, for the skyline
  const site = { sky: 0, far: 0, near: 0, tower: 0, lights: 0 };
  // Called by world.js before anything is shown
  function prepare() {
    if (!willBuild) return;
    body.classList.add('constructing');
    SKYLINE.construct(site);
  }

  /* ─── The crew ─────────────────────────── */
  const px = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
  const ANTENNA = c => px(7, 0, 2, 2, c) + px(7, 2, 2, 1, '#6b7799');
  const CREW = {
    planner:  { c: '#ff8c42', kit: c => ANTENNA(c) + px(13, 9, 4, 5, '#f4f6fb') + px(14, 10, 2, 1, '#6b7799') + px(14, 12, 2, 1, '#6b7799') },   // clipboard
    designer: { c: '#a78bfa', kit: c => px(3, 1, 9, 2, c) + px(2, 2, 2, 1, c) + px(7, 0, 1, 1, c) + px(14, 7, 1, 5, '#b98a5a') + px(14, 5, 1, 2, '#ff334d') },   // beret, brush
    builder:  { c: '#ffd25e', kit: c => px(4, 0, 8, 3, c) + px(2, 3, 12, 1, c) + px(14, 7, 1, 6, '#b98a5a') + px(13, 6, 3, 2, '#aab3c8') },   // hard hat, hammer
    frontend: { c: '#4ade80', kit: c => ANTENNA(c) + px(2, 4, 1, 4, c) + px(13, 4, 1, 4, c) + px(14, 8, 1, 5, '#aab3c8') + px(13, 7, 1, 1, '#aab3c8') + px(15, 7, 1, 1, '#aab3c8') },   // headphones, wrench
    writer:   { c: '#38bdf8', kit: c => ANTENNA(c) + px(14, 6, 1, 5, '#ffd25e') + px(14, 11, 1, 1, '#0c1020') + px(14, 5, 1, 1, '#f472b6') },   // pencil
    tester:   { c: '#f472b6', kit: c => ANTENNA(c) + px(13, 6, 4, 1, '#dde3ef') + px(13, 9, 4, 1, '#dde3ef') + px(13, 7, 1, 2, '#dde3ef') + px(16, 7, 1, 2, '#dde3ef') + px(14, 10, 1, 3, '#b98a5a') },   // magnifier
  };
  const NAMES = Object.keys(CREW);

  const sprite = ({ c, kit }) => `
    <svg viewBox="0 0 18 19" width="54" height="57" shape-rendering="crispEdges">
      ${px(2, 5, 1, 3, '#aab3c8')}${px(13, 5, 1, 3, '#aab3c8')}
      ${px(3, 3, 10, 7, '#dde3ef')}${px(4, 4, 8, 5, '#0c1020')}
      <g class="p-eyes">${px(5, 5, 2, 2, c)}${px(9, 5, 2, 2, c)}</g>${px(6, 8, 4, 1, c)}
      ${px(2, 10, 2, 3, '#aab3c8')}${px(12, 10, 2, 3, '#aab3c8')}
      ${px(4, 10, 8, 4, c)}${px(7, 11, 2, 2, '#0c1020')}
      ${px(5, 14, 2, 1, '#6b7799')}${px(9, 14, 2, 1, '#6b7799')}
      <g class="agent-flame">${px(5, 15, 2, 2, '#ffd25e')}${px(9, 15, 2, 2, '#ffd25e')}${px(5, 17, 2, 1, '#ff8c42')}${px(9, 17, 2, 1, '#ff8c42')}</g>
      ${kit(c)}
    </svg>`;

  /* ─── Time: can be stopped at any moment ── */
  class Stopped extends Error {}
  let dead = false;
  const smooth = p => p * p * (3 - 2 * p);
  const linear = p => p;

  function tween(ms, step, ease = smooth) {
    return new Promise((resolve, reject) => {
      let done = 0, last = performance.now();
      requestAnimationFrame(function frame(now) {
        if (dead) { reject(new Stopped()); return; }
        done += clamp(0, now - last, 100);   // a hidden tab pauses the build
        last = now;
        const p = Math.min(1, done / ms);
        try { step(ease(p)); } catch (err) { reject(err); return; }
        p < 1 ? requestAnimationFrame(frame) : resolve();
      });
    });
  }
  const wait = ms => tween(ms, () => {}, linear);
  const quiet = p => { p.catch(() => {}); return p; };   // for moves nobody waits on

  /* ─── Stage ────────────────────────────── */
  let stage = null, crew = {}, bars = {}, skip = null, whenDone = null;

  function makeAgent(name) {
    const el = document.createElement('div');
    el.className = 'agent';
    el.style.setProperty('--c', CREW[name].c);
    el.innerHTML = `<div class="agent-body">${sprite(CREW[name])}</div><span class="agent-name">${name}</span><div class="agent-say" hidden></div>`;
    stage.appendChild(el);
    const bodyEl = $('.agent-body', el), bubble = $('.agent-say', el);
    let quietAt = 0;
    const a = {
      name, el, x: 0, y: 0, cargo: null,
      get w() { return isSmall() ? 40 : 54; },
      get h() { return isSmall() ? 42 : 57; },
      set(x, y) {
        const lean = clamp(-16, (x - a.x) * 1.6, 16);
        a.x = x; a.y = y;
        el.style.transform = `translate(${x}px, ${y}px)`;
        bodyEl.style.rotate = `${lean}deg`;
        el.classList.toggle('near-right', x > innerWidth - 250);
        el.classList.toggle('near-top', y < 70);
      },
      // `target` may be a function, so a robot can follow something that moves
      async to(target, ms) {
        const goal = typeof target === 'function' ? target : () => target;
        const from = { x: a.x, y: a.y }, g0 = goal();
        const dist = Math.hypot(g0.x - from.x, g0.y - from.y), arc = Math.min(60, dist * 0.14);
        await tween(ms || clamp(220, dist * 1.05, 760), p => {
          const g = goal();
          a.set(from.x + (g.x - from.x) * p, from.y + (g.y - from.y) * p - Math.sin(p * Math.PI) * arc);
        });
        bodyEl.style.rotate = '0deg';
      },
      say(text, ms = 1900) {
        bubble.textContent = text;
        bubble.hidden = false;
        const mine = ++quietAt;
        setTimeout(() => { if (mine === quietAt) bubble.hidden = true; }, ms);
      },
      carry(node) {
        a.cargo = document.createElement('div');
        a.cargo.className = 'agent-cargo';
        a.cargo.appendChild(node);
        el.appendChild(a.cargo);
      },
      drop() { a.cargo?.remove(); a.cargo = null; },
    };
    return a;
  }

  function openStage() {
    stage = document.createElement('div');
    stage.className = 'agents';
    stage.setAttribute('aria-hidden', 'true');
    stage.innerHTML = `
      <section class="crew-app">
        <header class="win-bar"><span class="win-title"><b>⚙</b>agents.app — building PNT.OS</span></header>
        <div class="crew-body">
          <ul class="crew-rows">${NAMES.map(n => `<li data-n="${n}" style="--c:${CREW[n].c}"><b>${n}</b><span>waiting</span><i><u></u></i></li>`).join('')}</ul>
          <div class="crew-log"></div>
        </div>
        <div class="crew-total"><span></span></div>
      </section>`;
    body.appendChild(stage);
    NAMES.forEach(n => { bars[n] = 0; crew[n] = makeAgent(n); });

    skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'crew-skip';
    skip.textContent = 'Skip build →';
    skip.addEventListener('click', finish);
    body.appendChild(skip);
    document.addEventListener('keydown', onKey);
  }
  function onKey(e) {
    if (e.repeat || !['Enter', 'Escape', ' '].includes(e.key)) return;
    e.preventDefault();
    finish();
  }

  function log(name, text) {
    const p = document.createElement('p');
    p.style.setProperty('--c', CREW[name].c);
    p.innerHTML = `<b>${name}</b> <span></span>`;
    p.lastChild.textContent = text;
    $('.crew-log', stage).appendChild(p);
  }
  function job(name, progress, text) {
    const row = $(`[data-n="${name}"]`, stage);
    bars[name] = progress;
    if (text) $('span', row).textContent = text;
    row.classList.toggle('busy', progress > 0 && progress < 1);
    $('u', row).style.transform = `scaleX(${progress})`;
    $('.crew-total span', stage).style.transform = `scaleX(${NAMES.reduce((sum, n) => sum + bars[n], 0) / NAMES.length})`;
  }

  function sparks(x, y, color, n = 9) {
    for (let i = 0; i < n; i++) {
      const el = document.createElement('i');
      el.className = 'spark';
      el.style.background = i % 3 ? color : '#fff';
      stage.appendChild(el);
      const a = Math.random() * Math.PI * 2, d = 14 + Math.random() * 34;
      el.animate([
        { transform: `translate(${x}px, ${y}px)`, opacity: 1 },
        { transform: `translate(${x + Math.cos(a) * d}px, ${y + Math.sin(a) * d + 16}px)`, opacity: 0 },
      ], { duration: 320 + Math.random() * 260, easing: 'ease-out' }).onfinish = () => el.remove();
    }
  }

  const app = () => $('.crew-app', stage).getBoundingClientRect();
  const visible = el => Boolean(el && el.getClientRects().length);
  // Where each robot waits: around agents.app, or above the status strip on a phone
  function home(name) {
    const i = NAMES.indexOf(name), r = app(), a = crew[name];
    if (isSmall()) return { x: innerWidth * (0.03 + i * 0.165), y: r.top - a.h - 4 };
    return { x: r.left + (r.width - a.w) * (i / 5), y: r.top - a.h - 14 - (i % 2) * 34 };
  }
  const goHome = name => quiet(crew[name].to(() => home(name)));

  /* ─── The jobs ─────────────────────────── */
  async function paintSky() {
    const me = crew.designer, r = desktop.getBoundingClientRect();
    log('designer', 'painting the sky over Paris, live time of day');
    await me.to({ x: r.left + r.width * 0.08, y: r.top + 10 }, 420);
    let puff = 0;
    await tween(2700, p => {
      site.sky = p;
      job('designer', p * 0.8, 'painting the sky');
      const swing = 0.5 - 0.42 * Math.cos(p * Math.PI * 5);
      me.set(r.left + r.width * swing, r.top + 6 + p * r.height * 0.72);
      if (p - puff > 0.035) { puff = p; sparks(me.x + me.w / 2, me.y + me.h * 0.7, CREW.designer.c, 4); }
    }, linear);
    job('designer', 0.8, 'sky is up');
    goHome('designer');
  }

  async function raiseCity() {
    const me = crew.builder;
    log('builder', 'Haussmann rooftops first, then the tower');
    const g = () => SKYLINE.tower();
    await me.to({ x: 20, y: g().ground - 150 }, 420);
    let hit = 0;
    await tween(2100, p => {
      site.far = Math.min(1, p * 1.7);
      site.near = p;
      job('builder', p * 0.3, 'raising the rooftops');
      me.set(20 + (innerWidth - 110) * p, g().ground - 150 - Math.abs(Math.sin(p * 22)) * 12);
      if (p - hit > 0.09) { hit = p; sparks(me.x + me.w / 2, g().ground - 40, '#ffd25e', 5); FX.sfx.tick(); }
    }, linear);

    log('builder', 'Eiffel Tower: going up');
    me.say('This is the big one 🗼');
    const spot = p => {
      const t = g(), side = Math.sin(p * Math.PI * 9);
      return { x: t.x - me.w / 2 + side * (t.halfAt(Math.min(0.99, p)) + 34), y: t.ground - t.height * p - me.h * 0.75 };
    };
    await me.to(() => spot(0), 420);
    hit = 0;
    await tween(3700, p => {
      site.tower = p;
      job('builder', 0.3 + p * 0.6, 'building the Eiffel Tower');
      const s = spot(p);
      me.set(s.x, s.y);
      if (p - hit > 0.045) { hit = p; const t = g(); sparks(t.x, t.ground - t.height * p, '#ffd25e', 4); FX.sfx.tick(); }
    }, linear);
    site.tower = 1;
    FX.sfx.bonk();
  }

  // Two robots pull the bars into place
  async function hangBars() {
    const [a, b] = [crew.frontend, crew.planner];
    log('frontend', 'menu bar and taskbar');
    for (const [sel, from] of [['.menubar', -44], ['.taskbar', 54]]) {
      const bar = $(sel), r = bar.getBoundingClientRect(), top = from < 0;
      const y = top ? r.bottom - 6 : r.top - a.h + 6;
      await Promise.all([a.to({ x: innerWidth * 0.12, y: y + from }, 360), b.to({ x: innerWidth * 0.88 - b.w, y: y + from }, 360)]);
      bar.classList.add('placed');
      bar.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], { duration: 420, easing: 'ease-in-out' });
      await Promise.all([a.to({ x: innerWidth * 0.12, y }, 420), b.to({ x: innerWidth * 0.88 - b.w, y }, 420)]);
      FX.sfx.bonk();
      sparks(a.x + a.w / 2, top ? r.bottom : r.top, CREW.frontend.c, 7);
      sparks(b.x + b.w / 2, top ? r.bottom : r.top, CREW.planner.c, 7);
      job('frontend', top ? 0.1 : 0.2, 'fitting the bars');
    }
  }

  async function placeIcons() {
    const icons = [...document.querySelectorAll('#desktop-icons .desk-icon')];
    const total = icons.length;
    let next = 0, done = 0;
    log('frontend', `${total} icons to deliver`);
    const pickup = me => {
      const r = app();
      return isSmall() ? { x: innerWidth * (me.name === 'frontend' ? 0.2 : 0.65), y: r.top - 150 } : { x: r.left - me.w - 8, y: r.top + (me.name === 'frontend' ? 30 : 130) };
    };
    async function courier(me) {
      while (next < total) {
        const icon = icons[next++];
        await me.to(pickup(me), 300);
        const copy = document.createElement('div');
        copy.className = 'desk-icon';
        copy.dataset.app = icon.dataset.app;
        copy.innerHTML = icon.innerHTML;
        me.carry(copy);
        const r = icon.getBoundingClientRect();
        await me.to({ x: r.left + r.width / 2 - me.w / 2, y: r.top - (isSmall() ? 34 : 46) }, 430);
        me.drop();
        icon.classList.add('placed');
        icon.animate([{ transform: 'translateY(-9px)' }, { transform: 'translateY(3px)' }, { transform: 'none' }], { duration: 240, easing: 'ease-out' });
        sparks(r.left + r.width / 2, r.top + r.height * 0.45, CREW[me.name].c, 7);
        FX.sfx.open();
        job('frontend', 0.2 + (++done / total) * 0.7, `placing ${icon.lastElementChild.textContent}`);
      }
      goHome(me.name);
    }
    await Promise.all([courier(crew.frontend), courier(crew.planner)]);
    log('frontend', 'all icons in place, double-click works');
  }

  async function type(el, ms) {
    const text = el.textContent;
    el.textContent = '';
    await tween(ms, p => {
      const n = Math.round(text.length * p);
      if (n !== el.textContent.length) { el.textContent = text.slice(0, n); if (n % 3 === 0) FX.sfx.key(); }
    }, linear);
    el.textContent = text;
  }

  async function writeThings() {
    const me = crew.writer, card = $('.widget-clock'), sticky = $('.sticky');
    log('writer', 'about.txt, career/ and skills.sh, straight from Paul');
    me.say('Three years of experience, no typos');
    await tween(1900, p => job('writer', p * 0.45, 'writing about.txt and career/'), linear);
    if (visible(card)) {
      LIFE.updateWidgets();
      const lines = ['w-greet', 'w-time', 'w-date', 'w-status'].map(id => document.getElementById(id));
      const r = card.getBoundingClientRect();
      await me.to({ x: r.left - me.w - 6, y: r.top + 24 });
      card.classList.add('placed');
      card.animate([{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }], { duration: 260 });
      const texts = lines.map(l => l.textContent);
      card.style.minHeight = `${r.height}px`;
      lines.forEach(l => { l.textContent = ''; });
      for (const [i, line] of lines.entries()) {
        line.textContent = texts[i];
        await type(line, 260);
        job('writer', 0.5 + i * 0.1, 'typing the clock widget');
      }
    }
    if (visible(sticky)) {
      const r = sticky.getBoundingClientRect();
      await me.to({ x: Math.max(4, r.left - me.w - 4), y: r.top + 20 });
      sticky.classList.add('placed');
      sticky.animate([{ opacity: 0, transform: 'rotate(14deg) scale(1.5)' }, { opacity: 1, transform: 'rotate(-4deg) scale(1)' }], { duration: 240, easing: 'ease-in' });
      FX.sfx.bonk();
      await wait(260);
      log('writer', 'left a note for recruiters');
    }
    job('writer', 1, 'done');
    goHome('writer');
  }

  async function lightsOn() {
    const night = SKYLINE.tower().night;
    if (night) {
      log('designer', 'lights on in 3, 2, 1…');
      crew.designer.say('Lights! ✨');
      await wait(450);
      for (const v of [1, 0, 1, 0, 1]) { site.lights = v; FX.sfx.tick(); await wait(v ? 90 : 60); }
      FX.sfx.granted();
    } else {
      log('designer', 'daylight in Paris, so the lights stay off');
      site.lights = 1;
    }
    const t = SKYLINE.tower();
    sparks(t.x, t.ground - t.height, '#ffd25e', 16);
    job('designer', 1, 'done');
    job('builder', 0.95, 'city finished');
    goHome('builder');
    await wait(500);
  }

  // The tester finds a real-looking bug pulling an icon off the wall
  async function test() {
    const me = crew.tester, icon = $('.desk-icon[data-app="career"]');
    const r = icon.getBoundingClientRect(), at = { x: r.right - 30, y: r.top + r.height / 2 - 13 };
    log('tester', 'checking everything twice');
    job('tester', 0.2, 'testing the desktop');
    const bug = document.createElement('div');
    bug.className = 'bug';
    bug.innerHTML = FRIENDS.BUG_SVG;
    stage.appendChild(bug);
    const from = { x: at.x + 250, y: at.y + 190 }, angle = Math.atan2(at.y - from.y, at.x - from.x);
    quiet(me.to({ x: at.x + 230, y: at.y - 20 }, 800));
    await tween(850, p => { bug.style.transform = `translate(${from.x + (at.x - from.x) * p}px, ${from.y + (at.y - from.y) * p}px) rotate(${angle}rad)`; }, linear);
    icon.style.transformOrigin = '20% 10%';
    icon.style.rotate = '16deg';
    FX.sfx.error();
    me.say('Bug in career/! 🐛');
    log('tester', 'bug found: career/ is hanging off the wall');
    job('tester', 0.5, 'found a bug');
    await wait(750);

    const x = me.x + 6, y = me.y + me.h * 0.4, tx = at.x + 13, ty = at.y + 13;
    const zap = document.createElement('div');
    zap.className = 'zap';
    zap.style.cssText = `--c:${CREW.tester.c};width:${Math.hypot(tx - x, ty - y)}px;transform:translate(${x}px, ${y}px) rotate(${Math.atan2(ty - y, tx - x)}rad)`;
    stage.appendChild(zap);
    FX.sfx.squash();
    bug.classList.add('splat');
    sparks(tx, ty, '#a3e635', 14);
    await wait(130);
    zap.remove();
    const fixer = crew.frontend;
    await fixer.to({ x: r.left + r.width / 2 - fixer.w / 2, y: r.top - fixer.h + 14 }, 480);
    icon.style.transition = 'rotate 0.2s';
    icon.style.rotate = '0deg';
    FX.sfx.bonk();
    sparks(r.left + r.width / 2, r.top + 20, CREW.frontend.c, 8);
    log('frontend', 'fixed, and bolted down this time');
    job('frontend', 1, 'done');
    await wait(260);
    bug.remove();
    job('tester', 1, '1 bug found, 1 fixed');
    goHome('frontend');
    goHome('tester');
  }

  // Byte goes in last. The real one takes over from this copy when the desktop starts.
  async function switchOnByte() {
    const [a, b] = [crew.builder, crew.planner];
    log('planner', 'last part: Byte');
    job('planner', 0.7, 'delivering Byte');
    const ground = desktop.getBoundingClientRect().bottom;
    const x = isSmall() ? 8 : 120;   // where life.js puts Byte
    const holder = document.createElement('div');
    holder.innerHTML = LIFE.SPRITE;
    a.carry(holder);
    const high = { x: x + 28 - a.w / 2, y: ground - 58 - (isSmall() ? 34 : 46) };
    await Promise.all([a.to(high, 800), b.to({ x: high.x + a.w + 14, y: high.y + 8 }, 800)]);
    FX.sfx.bonk();
    b.say('Wake up, Byte!');
    await wait(420);
    holder.querySelectorAll('.p-eyes, .p-mouth, .p-led').forEach(e => { e.style.opacity = 1; });
    FX.sfx.chirp();
    sparks(x + 28, ground - 40, '#4ade80', 10);
    job('builder', 1, 'done');
    await wait(500);
  }

  async function handOver() {
    job('planner', 1, 'done');
    log('planner', 'desktop ready. Over to you, visitor');
    crew.planner.say('Ship it! 🚀');
    FX.sfx.granted();
    await wait(850);
    FX.sfx.whoosh();
    // Byte stays where he is while the builder leaves
    const cargo = crew.builder.cargo;
    if (cargo) {
      const r = cargo.getBoundingClientRect();
      Object.assign(cargo.style, { left: `${r.left}px`, top: `${r.top}px`, transform: 'none' });
      stage.appendChild(cargo);
    }
    await Promise.all(NAMES.map(async (n, i) => {
      await wait(i * 55);
      await crew[n].to({ x: crew[n].x + (i - 2.5) * 40, y: -140 }, 520);
    }));
  }

  /* ─── Run it ───────────────────────────── */
  async function build(done) {
    whenDone = done;
    try {
      openStage();
      if (getComputedStyle(stage).position !== 'fixed') throw new Error('agents.css is missing');
      const panel = $('.crew-app', stage);
      panel.animate([{ opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1 }], { duration: 280, easing: 'ease-out' });
      FX.sfx.open();
      // The skyline is redrawn on every frame while it goes up
      (function redraw() {
        if (dead) return;
        SKYLINE.construct(site);
        requestAnimationFrame(redraw);
      })();

      NAMES.forEach((n, i) => {
        const h = home(n);
        crew[n].set(i % 2 ? innerWidth + 60 + i * 20 : -120 - i * 20, h.y - 80 + i * 30);
        goHome(n);
      });
      FX.sfx.whirr();
      log('planner', 'the desktop is empty. Six agents, one PNT.OS, go');
      job('planner', 0.1, 'handing out the work');
      await wait(850);
      crew.planner.say('OK team, build it!');
      await wait(450);

      // From here everybody works at the same time
      const sky = paintSky();
      const city = wait(700).then(raiseCity);
      const front = wait(350).then(hangBars).then(placeIcons);
      const words = wait(1500).then(writeThings);
      await Promise.all([sky, city, front, words]);
      job('planner', 0.5, 'checking the work');
      await lightsOn();
      await test();
      await switchOnByte();
      await handOver();
    } catch (err) {
      if (!dead) console.error('The agents stopped early. Showing the finished desktop.', err);
    }
    finish();
  }

  // Safe at any point: whatever was built so far, the desktop ends up complete
  function finish() {
    if (dead) return;
    dead = true;
    // Each step on its own, so one failing can't keep the desktop from opening
    const old = stage;
    [
      () => body.classList.add('crew-built'),
      () => body.classList.remove('constructing'),
      () => document.removeEventListener('keydown', onKey),
      () => skip?.remove(),
      () => SKYLINE.construct(null),
      () => LIFE.updateWidgets(),
      () => document.querySelectorAll('.placed').forEach(el => el.classList.remove('placed')),
      () => { const { style } = $('.desk-icon[data-app="career"]'); style.rotate = style.transition = style.transformOrigin = ''; },
      () => { $('.widget-clock').style.minHeight = ''; },
      // The copy of Byte stays until the real one is there, then the stage is cleared
      () => old?.querySelectorAll('.agent, .crew-app, .bug, .zap').forEach(el => el.remove()),
      () => document.addEventListener('pnt:ready', () => old?.remove(), { once: true }),
      () => setTimeout(() => old?.remove(), 1500),
      () => whenDone?.(),
    ].forEach(step => { try { step(); } catch (err) { console.error(err); } });
  }

  // From the terminal: reload and go straight to the build
  function rebuild() {
    sessionStorage.setItem('pnt-rebuild', '1');
    sessionStorage.setItem('pnt-logged-in', '1');
    location.href = location.pathname + location.search;
  }

  return { willBuild, prepare, build, rebuild };
})();
