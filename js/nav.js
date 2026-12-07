/*
 * Section nav: a sticky top bar with a trail of water drops (css/nav.css).
 *
 * - the active section's link gets aria-current="location" (bigger, bobbing drop)
 * - links before it get .is-past (filled drops); links after it stay hollow
 * - a line runs through the drops; its solid part grows as you read and
 *   reaches each drop when that section becomes active
 */

export function initNav(bar) {
  const links = [...bar.querySelectorAll("a[href^='#']")];
  const items = links.map(a => a.closest("li"));
  const targets = links.map(a => document.querySelector(a.getAttribute("href")));
  const row = bar.querySelector(".trail-row");
  const list = row.querySelector("ol");
  const svg = row.querySelector(".trail-line");
  const unread = svg.querySelector(".trail-unread");
  const read = svg.querySelector(".trail-read");

  // ---------- geometry ----------
  // xs: each drop's center along the row; starts: the scroll position at which
  // each section becomes active (its top reaches the middle of the screen).
  let xs = [], starts = [];

  function measure() {
    const r = list.getBoundingClientRect();
    const boxes = links.map(a => a.querySelector(".trail-drop-box").getBoundingClientRect());
    xs = boxes.map(b => b.left + b.width / 2 - r.left);
    const y = boxes[0].top + boxes[0].height / 2 - r.top;

    // The line spans the whole (possibly scrolling) row.
    svg.style.width = `${list.scrollWidth}px`;
    for (const line of [unread, read]) {
      line.setAttribute("y1", y);
      line.setAttribute("y2", y);
      line.setAttribute("x1", xs[0]);
    }
    unread.setAttribute("x2", xs.at(-1));

    const maxScroll = document.documentElement.scrollHeight - innerHeight;
    starts = targets.map(sec => Math.min(maxScroll, scrollY + sec.getBoundingClientRect().top - innerHeight / 2));
    starts[starts.length - 1] = maxScroll;      // the short last section is active at the bottom
    drawLine();
  }

  // Piecewise: between two sections' start points, the line runs between their drops.
  function drawLine() {
    if (!xs.length) return;
    const y = scrollY;
    let x = xs[0];
    if (y >= starts.at(-1)) x = xs.at(-1);
    else {
      for (let i = 0; i < starts.length - 1; i++) {
        if (y >= starts[i] && y < starts[i + 1]) {
          const k = (y - starts[i]) / Math.max(1, starts[i + 1] - starts[i]);
          x = xs[i] + k * (xs[i + 1] - xs[i]);
        }
      }
    }
    read.setAttribute("x2", x);
    read.style.visibility = y < starts[0] ? "hidden" : "";   // empty on the hero
  }

  // Called from the page's scroll frame (one rAF per scroll burst, in main.js).
  // The bar's line follows the scroll position directly (no easing).
  // The observer only fires when a section crosses the middle of the screen, which the
  // short last section never does, so also re-check when reaching or leaving the bottom.
  let wasAtBottom = false;
  function setProgress() {
    drawLine();
    const atBottom = scrollY >= document.documentElement.scrollHeight - innerHeight - 2;
    if (atBottom !== wasAtBottom && !lockUntilScrollEnds) setActive(currentSection());
    wasAtBottom = atBottom;
  }

  // ---------- active section ----------
  let active = -1;
  let lockUntilScrollEnds = false;     // after a click, ignore sections passed on the way

  function setActive(i) {
    if (i === active) return;
    if (active >= 0) links[active].removeAttribute("aria-current");
    active = i;
    if (i >= 0) {
      links[i].setAttribute("aria-current", "location");
      keepInRow(links[i]);
    }
    items.forEach((li, k) => li.classList.toggle("is-past", i >= 0 && k < i));
  }

  // On narrow screens the row scrolls sideways: center the active item.
  // (Scrolls only the row, so it never interrupts the page's own smooth scroll.)
  function keepInRow(link) {
    if (row.scrollWidth <= row.clientWidth) return;
    const li = link.closest("li");
    row.scrollTo({
      left: li.offsetLeft + li.offsetWidth / 2 - row.clientWidth / 2,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
    });
  }

  // Active = the last linked section whose top has passed the middle of the screen.
  // Before the first one (the hero) nothing is active. At the very bottom of the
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

  // Click: the page smooth-scrolls (CSS); the active drop changes right away.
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
  // Also re-check when any scroll ends: a jump into a long stretch where no linked section
  // crosses the middle (like the ocean → rain transition) wouldn't fire the observer.
  addEventListener("scrollend", () => (lockUntilScrollEnds ? unlock() : setActive(currentSection())));

  // ---------- re-measure ----------
  // On resize, after fonts load, and when the page's height changes (charts loading).
  addEventListener("resize", measure);
  document.fonts?.ready.then(measure);
  new ResizeObserver(measure).observe(document.body);

  measure();
  setActive(currentSection());
  return { setProgress };
}
