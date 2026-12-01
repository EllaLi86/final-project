// Paints continents and country borders on top of the sea-surface map, so ocean cells are cut
// off at the coastline. Load this AFTER main.js; main.js itself needs no changes.
//
// How it hooks in: main.js calls draw() whenever the map changes. This file wraps that
// function so the land overlay is painted right after the SST cells, and reuses main.js's
// own globals (ctx, transform, mapW, mapH, lonX, latY, landColor). If you rename those in
// main.js, update the names here. Wrapped in an IIFE so nothing here clashes with main.js.
(() => {
  let landShape = null, borders = null;

  fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json")
    .then((r) => r.json())
    .then((world) => {
      landShape = world.objects.land ? topojson.feature(world, world.objects.land)
                                     : topojson.merge(world, world.objects.countries.geometries);
      borders = topojson.mesh(world, world.objects.countries);
      draw();                                           // repaint once the outlines have arrived
    })
    .catch((err) => console.warn("Land outlines not loaded; SST map drawn without them.", err));

  const baseDraw = draw;
  window.draw = function () { baseDraw(); overlay(); };

  function overlay() {
    if (!landShape || !mapW) return;
    const t = transform;
    // A spherical equirectangular projection, rotated so longitude 0..360 runs left to right like
    // this map. d3 cuts polygons correctly where they cross the seam (a plain x/y transform would
    // draw a horizontal streak for islands like Fiji that straddle 180 degrees).
    const path = d3.geoPath(d3.geoEquirectangular().rotate([-180, 0]).precision(0.1)
      .scale(mapW / (2 * Math.PI)).translate([mapW / 2, latY()(0)]), ctx);
    const first = Math.floor(-t.x / t.k / mapW) - 1, last = Math.floor((mapW - t.x) / t.k / mapW) + 1;

    ctx.save();
    ctx.translate(t.x, t.y); ctx.scale(t.k, t.k);
    ctx.fillStyle = landColor;
    ctx.strokeStyle = "rgba(70,70,70,0.6)"; ctx.lineWidth = 0.6 / t.k;
    for (let n = first; n <= last; n++) {               // the map repeats every 360 degrees like main.js's cells
      ctx.save(); ctx.translate(n * mapW, 0);
      ctx.beginPath(); path(landShape); ctx.fill();
      ctx.beginPath(); path(borders); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }
})();