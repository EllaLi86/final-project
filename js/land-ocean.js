/*
 * Land → ocean transition before Section 02: a coastline pan (css/land-ocean.css).
 *
 * Scroll-scrubbed: every visual is a pure function of scroll progress p (0 → 1).
 * Nothing moves on its own (stage, progress and redraws: js/scroll-scene.js).
 *
 * Story: the camera travels sideways from a warm, sunny land scene past a small town,
 * across the beach and out over the sea, while orange heat arrows drift out to sea;
 * then it dips under the waves. The sections on both sides use the light page
 * background, so the camera rises back above the surface at the end and the sky
 * fades to transparent: both the first and last frames show the real page color.
 */

import { createScrollScene, ease, hexRgb, lerp, mixRgb, mulberry32, rgb, seg, windowOpacity } from "./scroll-scene.js";

// --------------------------------------------------
// Settings
// --------------------------------------------------

const SAND_SKY = hexRgb("#f6e9d6");
const SEA_SKY = hexRgb("#bcd8ea");
const GROUND = "#d9c2a0";
const BUILDING = "#b9a184";
const SEA_TOP = "#3d7fae";
const SEA_DEEP_A = hexRgb("#1f5f8f");
const SEA_DEEP_B = hexRgb("#0c2f4a");
const ARROW = [220, 90, 40];
const STILL_P = 0.33;               // reduced motion: the beach, the sea and the arrows in view


// --------------------------------------------------
// Setup
// --------------------------------------------------

export function initLandOcean(section) {
  const captions = [...section.querySelectorAll(".scene-caption")];

  // The town and the arrows: created once (fewer on small screens)
  const small = innerWidth < 600;
  const rand = mulberry32(1850);
  const nBuildings = small ? 5 : 8;
  const buildings = Array.from({ length: nBuildings }, (_, i) => ({
    x: lerp(0.10, 0.76, i / (nBuildings - 1)),   // share of 1.1 × screen width (world x)
    h: 50 + rand() * 60                          // 50–110 px
  }));
  const nArrows = small ? 5 : 7;
  const arrowDy = Array.from({ length: nArrows }, () => (rand() - 0.5) * 14);

  // ---------- captions ----------
  function setCaptions(p) {
    const dip = ease(seg(p, 0.55, 0.9));
    captions[0].style.opacity = windowOpacity(p, 0.05, 0.35).toFixed(3);
    captions[1].style.opacity = windowOpacity(p, 0.45, 0.8).toFixed(3);
    captions[1].classList.toggle("is-under", dip > 0.5);
  }

  // ---------- drawing ----------
  function draw(ctx, p, W, H) {
    const pan = ease(seg(p, 0.1, 0.6));        // sideways camera travel
    const dip = ease(seg(p, 0.55, 0.9));       // camera goes under the water
    const rise = ease(seg(p, 0.9, 1));         // and back up at the end (light page)
    const offset = pan * 1.6 * W;
    const seaLevel = H * 0.55 - dip * H * 0.75 + rise * H * 1.3;
    const shore = 1.15 * W - offset;

    // a. sky: fades in from (and back out to) the page background
    ctx.globalAlpha = Math.min(seg(p, 0, 0.06), 1 - ease(seg(p, 0.9, 1)));
    ctx.fillStyle = rgb(mixRgb(SAND_SKY, SEA_SKY, pan));
    ctx.fillRect(0, 0, W, H);

    // b. sun: a soft glow, slower parallax, gone once underwater
    ctx.globalAlpha = 1 - dip;
    const sx = W - 80 - offset * 0.3, sy = 60;
    const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, 80);
    glow.addColorStop(0, "rgba(240,160,90,0.85)");
    glow.addColorStop(1, "rgba(240,160,90,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(sx - 80, sy - 80, 160, 160);
    ctx.globalAlpha = 1;

    // c. land: flat ground to the shoreline, a beach slope down to seaLevel + 30 over
    //    0.25W, then a drop-off into the deep (shared with the sea's floor). The floor
    //    moves with the sea level, so it stays out of view once the camera is underwater.
    const ground = seaLevel - 6;
    const floor = seaLevel + 1.4 * H;
    const shelfEnd = shore + 0.45 * W;
    const bed = x =>
      x <= shore ? ground
      : x <= shore + 0.25 * W ? lerp(ground, seaLevel + 30, (x - shore) / (0.25 * W))
      : x <= shelfEnd ? lerp(seaLevel + 30, floor, (x - shore - 0.25 * W) / (0.2 * W))
      : floor;
    if (shelfEnd > 0) {
      ctx.fillStyle = GROUND;
      ctx.beginPath();
      const xEnd = Math.min(W, shelfEnd);
      ctx.moveTo(0, floor);
      for (let x = 0; x <= xEnd + 3; x += 3) ctx.lineTo(x, bed(x));
      ctx.lineTo(xEnd + 3, floor);
      ctx.closePath();
      ctx.fill();

      // the town, moving with the camera
      ctx.fillStyle = BUILDING;
      const bw = 0.06 * W;
      for (const b of buildings) {
        const x = b.x * 1.1 * W - offset;
        if (x + bw < 0 || x > W) continue;
        ctx.fillRect(x, ground - b.h, bw, b.h);
      }
    }

    // d. sea: from just past the shoreline to the right edge, under a static wave
    const x0 = Math.max(0, shore + 0.08 * W);
    if (x0 < W && seaLevel < H + 10) {
      const surface = x => seaLevel + Math.sin(x / 30 + p * 10) * 4;
      const grad = ctx.createLinearGradient(0, seaLevel, 0, H);
      grad.addColorStop(0, SEA_TOP);
      grad.addColorStop(1, rgb(mixRgb(SEA_DEEP_A, SEA_DEEP_B, dip)));
      // The water's floor is the seabed, so it thins out at the shoreline.
      ctx.fillStyle = grad;
      ctx.beginPath();
      for (let x = x0; x <= W + 3; x += 3) ctx[x === x0 ? "moveTo" : "lineTo"](x, surface(x));
      for (let x = W + 3; x >= x0; x -= 3) ctx.lineTo(x, bed(x));
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = x0; x <= W + 3; x += 3) ctx[x === x0 ? "moveTo" : "lineTo"](x, surface(x));
      ctx.stroke();
    }

    // e. heat arrows: small orange chevrons drifting out to sea
    const arrowAlpha = 0.85 * (1 - ease(seg(dip, 0.2, 0.6)));
    if (arrowAlpha > 0) {
      ctx.fillStyle = `rgba(${ARROW.join(",")},${arrowAlpha.toFixed(3)})`;
      ctx.beginPath();
      for (let i = 0; i < nArrows; i++) {
        const x = (((i / nArrows + pan * 0.9) % 1) * 1.3 - 0.15) * W;
        const y = seaLevel - 26 + arrowDy[i];
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x + 12, y);
        ctx.lineTo(x, y + 5);
        ctx.lineTo(x + 3, y);
        ctx.closePath();
      }
      ctx.fill();
    }
  }

  createScrollScene(section, { draw, onProgress: setCaptions, stillP: STILL_P });
}
