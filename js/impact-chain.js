// Cause-and-effect arrows for the "What it means" section.
// Put <div id="impact-chain"></div> in index.html, then add  import "./impact-chain.js";  to main.js.
// Edit the text below to change the diagram. A branch with `question` gets a dashed arrow,
// meaning "scientists are still working this link out".

const CHAIN = {
  root: [
    { text: "Greenhouse gases trap extra heat" },
    { text: "The ocean absorbs about 91% of it"},
  ],
  branches: [
    { steps: [{ text: "More evaporation, warmer and moister air" }, { text: "Heavier rain in tropical storms" }] },
    { question: true, steps: [
      { text: "El Niño: a warm tropical Pacific"},
      { text: "The jet stream shifts south" },
      { text: "San Diego: stormier, often wetter winters"},
    ] },
  ],
};

const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
const withDelay = (e, d) => { e.style.setProperty("--d", d); return e; };

function node(step, isEnd) {
  const n = el("div", "ic-node" + (isEnd ? " ic-end" : ""));
  n.textContent = step.text;
  if (step.sub) { const s = el("small"); s.textContent = step.sub; n.append(s); }
  return n;
}

function build(host) {
  host.classList.add("ic");
  const flow = el("div", "ic-flow");
  flow.setAttribute("role", "group");
  flow.setAttribute("aria-label", "Cause and effect chain, from greenhouse gases to San Diego's weather");

  const root = el("div", "ic-root");
  CHAIN.root.forEach((s, i) => {
    root.append(withDelay(node(s), i * 2));
    if (i < CHAIN.root.length - 1) { const a = withDelay(el("span", "ic-arrow"), i * 2 + 1); a.setAttribute("aria-hidden", "true"); root.append(a); }
  });
  // arrow from the last root box (ocean warming) out toward every branch
  const feed = withDelay(el("span", "ic-arrow ic-feed"), CHAIN.root.length * 2 - 1);
  feed.setAttribute("aria-hidden", "true");
  root.append(feed);

  const branches = el("div", "ic-branches");
  const base = CHAIN.root.length * 2;
  CHAIN.branches.forEach(b => {
    const row = withDelay(el("div", "ic-branch" + (b.question ? " is-q" : "")), base);
    const tip = withDelay(el("i", "ic-tip"), base);
    tip.setAttribute("aria-hidden", "true");
    row.append(tip);
    b.steps.forEach((s, j) => {
      row.append(withDelay(node(s, j === b.steps.length - 1), base + 1 + j * 2));
      if (j < b.steps.length - 1) { const a = withDelay(el("span", "ic-arrow"), base + 2 + j * 2); a.setAttribute("aria-hidden", "true"); row.append(a); }
    });
    branches.append(row);
  });

  flow.append(root, branches);
  const cap = el("p", "ic-cap");
  cap.textContent = "Each arrow reads “leads to.” The dashed arrow marks a link scientists are still working out. Sources: IPCC AR6 (WGI), NOAA GFDL, Scripps / UC San Diego, City of San Diego kelp reports.";
  host.append(flow, cap);

  if (!("IntersectionObserver" in window)) { host.classList.add("is-in"); return; }
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { host.classList.add("is-in"); io.disconnect(); }
  }), { threshold: 0.25 });
  io.observe(host);
}

const host = document.querySelector("#impact-chain");
if (host) {
  const href = new URL("../css/impact-chain.css", import.meta.url).href;
  if (!document.querySelector(`link[href="${href}"]`)) {
    const l = el("link"); l.rel = "stylesheet"; l.href = href; document.head.append(l);
  }
  build(host);
}