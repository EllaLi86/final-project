/*
 * Sticky scrollytelling (reusable for any section). Scrolling stays completely normal:
 * no snapping, no keyboard or wheel hijacking.
 *
 * Markup:
 *   <div class="sticky-group" data-sticky-steps>
 *     <section class="sticky-section" id="…">
 *       <div class="sticky-steps">
 *         <div class="sticky-step" data-step="02-1">
 *           <div class="sticky-text">…</div>
 *           <div class="sticky-fig">…</div>      <!-- optional: this step's own visual on narrow screens -->
 *         </div>
 *         …
 *       </div>
 *       <div class="sticky-visual">…</div>       <!-- sticky on wide screens; hidden on narrow ones -->
 *     </section>
 *     …
 *   </div>
 *
 *   import { initStickySteps } from "./js/sticky-steps.js";
 *   initStickySteps(document.querySelector("[data-sticky-steps]"));
 *
 * What it does
 *   - The active step is the one crossing the middle of the screen (IntersectionObserver).
 *     It gets class "is-active", and a bubbling "step:enter" event (detail: { id, index, step })
 *     is dispatched on it, so the visual can update. Inactive steps fade (css/sticky-steps.css).
 */
export function initStickySteps(group) {
  if (!group) return null;
  const steps = [...group.querySelectorAll(".sticky-step")];

  let active = -1;
  function setActive(i) {
    if (i < 0 || i === active) return;     // between steps: the last one stays active
    active = i;
    steps.forEach((s, j) => s.classList.toggle("is-active", j === i));
    const step = steps[i];
    step.dispatchEvent(new CustomEvent("step:enter", { bubbles: true, detail: { id: step.dataset.step, index: i, step } }));
  }

  // A thin band across the middle of the screen; the step inside it is the active one
  const crossing = new Set();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => (e.isIntersecting ? crossing.add(e.target) : crossing.delete(e.target)));
    if (!crossing.size) return;
    const mid = window.innerHeight / 2;
    const hit = [...crossing].find((s) => { const r = s.getBoundingClientRect(); return r.top <= mid && r.bottom > mid; })
      ?? [...crossing][0];
    setActive(steps.indexOf(hit));
  }, { rootMargin: "-49% 0px -49% 0px" });
  steps.forEach((s) => io.observe(s));

  return {
    steps,
    get active() { return active; },
    /** Send "step:enter" again for the current step (e.g. once a chart's data has loaded). */
    replay() {
      const s = steps[active];
      if (s) s.dispatchEvent(new CustomEvent("step:enter", { bubbles: true, detail: { id: s.dataset.step, index: active, step: s } }));
    },
  };
}
