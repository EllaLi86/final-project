/*
 * Sticky top nav: a wave progress bar along its bottom edge and a water drop
 * under the link of the section being read. Both are decorative (aria-hidden);
 * the active link also gets aria-current="location".
 */

// --------------------------------------------------
// Settings
// --------------------------------------------------

const TRACK = "#c5d6e2";
const FILL = "#1f5f8f";
const WAVE_AMP = 1.5;            // px
const WAVE_LEN = 18;             // px
const WAVE_SPEED = 0.003;        // radians per ms
const DROP_W = 8;                // px, the drop's width

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");


// --------------------------------------------------
// Setup
// --------------------------------------------------

export function initNav(header) {
  const links = [...header.querySelectorAll("nav a[href^='#']")];
  const row = header.querySelector("nav");
  const targets = links.map(a => document.querySelector(a.getAttribute("href")));

  // ---------- elements ----------
  const canvas = document.createElement("canvas");
  canvas.className = "nav-wave";
  canvas.setAttribute("aria-hidden", "true");

  const drop = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  drop.setAttribute("class", "nav-drop");
  drop.setAttribute("viewBox", "0 0 8 11");
  drop.setAttribute("aria-hidden", "true");
  drop.innerHTML = '<path d="M4 0C4 0 0 5 0 7a4 4 0 0 0 8 0C8 5 4 0 4 0z"/>';

  // Screen readers get the progress as a number instead of the picture.
  const meter = document.createElement("span");
  meter.className = "sr-only";
  meter.setAttribute("role", "progressbar");
  meter.setAttribute("aria-label", "Reading progress");
  meter.setAttribute("aria-valuemin", "0");
  meter.setAttribute("aria-valuemax", "100");
  meter.setAttribute("aria-valuenow", "0");

  header.append(canvas, drop, meter);
  const ctx = canvas.getContext("2d");

  // ---------- wave progress bar ----------
  const wave = { w: 0, h: 0, progress: 0, running: false };

  function sizeCanvas() {
    const dpr = devicePixelRatio || 1;
    wave.w = canvas.clientWidth;
    wave.h = canvas.clientHeight;
    canvas.width = Math.round(wave.w * dpr);
    canvas.height = Math.round(wave.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawWave(performance.now());
  }

  function drawWave(t) {
    const { w, h, progress } = wave;
    if (!w) return;
    ctx.fillStyle = TRACK;
    ctx.fillRect(0, 0, w, h);
    const edge = progress * w;
    if (edge <= 0) return;

    // The fill's right edge is a little water surface: a sine wave running down
    // the bar's height, drifting over time (flat when motion is reduced).
    const amp = reducedMotion.matches || progress >= 1 ? 0 : WAVE_AMP;
    const phase = reducedMotion.matches ? 0 : t * WAVE_SPEED;
    ctx.fillStyle = FILL;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let y = 0; y <= h; y += 0.5) {
      ctx.lineTo(edge + amp * Math.sin((y / WAVE_LEN) * 2 * Math.PI + phase), y);
    }
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
  }

  function frame(t) {
    if (!wave.running) return;
    drawWave(t);
    requestAnimationFrame(frame);
  }

  function startWave() {
    if (wave.running || document.hidden || reducedMotion.matches) return;
    wave.running = true;
    requestAnimationFrame(frame);
  }

  const stopWave = () => { wave.running = false; };

  document.addEventListener("visibilitychange", () => (document.hidden ? stopWave() : startWave()));
  reducedMotion.addEventListener("change", () => {
    stopWave();
    drawWave(performance.now());
    startWave();
  });

  // Called from the page's scroll frame (one rAF per scroll burst, in main.js).
  function setProgress(p) {
    wave.progress = p;
    const pct = String(Math.round(p * 100));
    if (meter.getAttribute("aria-valuenow") !== pct) meter.setAttribute("aria-valuenow", pct);
    if (!wave.running) drawWave(performance.now());   // reduced motion: draw once per change
  }

  // ---------- droplet under the active link ----------
  let active = -1;
  let lockUntilScrollEnds = false;     // after a click, ignore sections passed on the way

  function placeDrop() {
    const link = links[active];
    if (!link) {
      drop.style.opacity = "0";
      return;
    }
    const h = header.getBoundingClientRect();
    const r = link.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    const center = r.left + r.width / 2;
    drop.style.left = `${center - h.left - DROP_W / 2}px`;
    // Hide it if the link is scrolled out of the (horizontally scrolling) link row.
    drop.style.opacity = center < rowBox.left || center > rowBox.right ? "0" : "1";
  }

  function setActive(i) {
    if (i === active) return;
    if (active >= 0) links[active].removeAttribute("aria-current");
    active = i;
    if (i >= 0) {
      links[i].setAttribute("aria-current", "location");
      keepInRow(links[i]);
    }
    placeDrop();
  }

  // On narrow screens the link row scrolls sideways: keep the active link in view.
  function keepInRow(link) {
    if (row.scrollWidth <= row.clientWidth) return;
    const left = link.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + link.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: left - (row.clientWidth - link.offsetWidth) / 2, behavior: reducedMotion.matches ? "auto" : "smooth" });
    }
  }

  // Active = the last linked section whose top has passed the middle of the screen.
  // Before the first one (e.g. on the hero) nothing is active. At the very bottom of the
  // page, a short last section (Credits) can't reach the middle, so use the screen's bottom.
  function currentSection() {
    const atBottom = scrollY >= document.documentElement.scrollHeight - innerHeight - 2;
    const mid = atBottom ? innerHeight - 1 : innerHeight / 2;
    let found = -1;
    targets.forEach((sec, i) => {
      if (sec && sec.getBoundingClientRect().top <= mid) found = i;
    });
    return found;
  }

  // Fires when a section crosses the middle line of the viewport.
  const observer = new IntersectionObserver(() => {
    if (!lockUntilScrollEnds) setActive(currentSection());
  }, { rootMargin: "-50% 0px -50% 0px" });
  targets.forEach(sec => sec && observer.observe(sec));

  // Click: the page smooth-scrolls (CSS); the drop moves right away.
  links.forEach((link, i) => link.addEventListener("click", () => {
    lockUntilScrollEnds = true;
    setActive(i);
    clearTimeout(unlock.timer);
    unlock.timer = setTimeout(unlock, 1500);        // in case scrollend never fires
  }));

  function unlock() {
    if (!lockUntilScrollEnds) return;
    lockUntilScrollEnds = false;
    setActive(currentSection());
  }
  addEventListener("scrollend", unlock);

  row.addEventListener("scroll", placeDrop, { passive: true });

  // ---------- re-measure ----------
  const remeasure = () => { sizeCanvas(); placeDrop(); };
  addEventListener("resize", remeasure);
  new ResizeObserver(remeasure).observe(header);
  document.fonts?.ready.then(remeasure);

  sizeCanvas();
  setActive(currentSection());
  // Turn on the slide only after the first placement, so it doesn't fly in from the left.
  requestAnimationFrame(() => requestAnimationFrame(() => drop.classList.add("is-ready")));
  startWave();

  return { setProgress };
}
