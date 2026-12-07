/*
 * Section nav: a trail of water drops fixed on the right (css/nav.css).
 *
 * - the active section's link gets aria-current="location" (bigger, bobbing drop)
 * - links above it get .is-past (filled drops); links below stay hollow
 * - the solid line behind the drops grows with reading progress for the whole page
 * - on the hero, before the first section, the trail fades out
 */

export function initNav(trail) {
  const links = [...trail.querySelectorAll("a[href^='#']")];
  const items = links.map(a => a.closest("li"));
  const targets = links.map(a => document.querySelector(a.getAttribute("href")));
  const readLine = trail.querySelector(".trail-read");

  // ---------- reading progress: the solid line ----------
  // Called from the page's scroll frame (one rAF per scroll burst, in main.js).
  function setProgress(p) {
    readLine.style.transform = `scaleY(${p})`;
  }

  // ---------- active section ----------
  let active = -1;
  let lockUntilScrollEnds = false;     // after a click, ignore sections passed on the way

  function setActive(i) {
    if (i === active) return;
    if (active >= 0) links[active].removeAttribute("aria-current");
    active = i;
    if (i >= 0) links[i].setAttribute("aria-current", "location");
    items.forEach((li, k) => li.classList.toggle("is-past", i >= 0 && k < i));
    trail.classList.toggle("is-hero", i < 0);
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
  addEventListener("scrollend", unlock);

  setActive(currentSection());
  return { setProgress };
}
