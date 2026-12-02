"""
Add the scroll-drawn global line chart. Run from the repo root (the folder with index.html):
  1. copy global-line.js into js/
  2. python3 add_global_line.py
Safe to run twice.
"""
from pathlib import Path

CSS = """
/* global-line.js */
.gl{padding:0}
.gl svg{display:block;width:100%;height:100%}
.gl text{font:12px var(--font-display);fill:var(--muted)}
.gl .domain,.gl .tick line{stroke:var(--line)}
.gl .gl-line{fill:none;stroke:var(--hot);stroke-width:2.4}
.gl .gl-band{fill:var(--ink)}
.gl .gl-base{stroke:var(--ink);stroke-dasharray:4 4;opacity:.45}
.gl .gl-dot{fill:var(--hot);stroke:var(--bg);stroke-width:2}
.gl .gl-read{fill:var(--ink);font-weight:500;font-size:13px}
.gl .gl-bandlabel{fill:var(--ink);font-weight:500}
"""

JS = """
// Scroll-drawn global-mean SST line (needs data/sst_meta.json)
import { initGlobalLine } from "./global-line.js";
d3.json("data/sst_meta.json")
  .then(meta => initGlobalLine(document.querySelector("#global-viz"), meta))
  .catch(err => console.warn("Global line chart not loaded:", err));
"""

for path, add, marker in [("css/climate-panels.css", CSS, "global-line.js"), ("js/main.js", JS, "global-line.js")]:
    p = Path(path)
    if not p.exists():
        print(f"!! {path} not found. Run this from the folder that contains index.html")
    elif marker in p.read_text():
        print(f"   {path}: already applied")
    else:
        p.write_text(p.read_text().rstrip("\n") + "\n" + add)
        print(f"ok {path}")
if not Path("js/global-line.js").exists():
    print("!! js/global-line.js is missing: copy it into js/ first")
