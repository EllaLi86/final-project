"""
Follow-up to precip_feasibility.py (analysis only): what IS strong in the precipitation data?
  1. Global-mean rain and SST by era (does rain follow warming?)
  2. Where on land is winter rain tied to El Niño (correlation with the Dec–Feb Niño 3.4 index)?
     Compared with where the long-term change is significant.
  3. Zonal bands: average-rain change by latitude band ("wet gets wetter / subtropics dry"?)

Usage: python3 data-prep/precip_extra.py CACHE_DIR OUT_DIR   (CACHE_DIR from precip_feasibility.py fetch)
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy import stats

ROOT = Path(__file__).resolve().parent.parent
cache, out = Path(sys.argv[1]), Path(sys.argv[2])
m = np.load(cache / "monthly.npz")
lat, lon = m["lat"], m["lon"]
pr = m["pr_mon"] * 86400.0
ny = pr.shape[0] // 12
years = np.arange(1850, 1850 + ny)
pr_y = pr.reshape(ny, 12, *pr.shape[1:])
ann = pr_y.mean(1)
w = np.cos(np.deg2rad(lat))[:, None] * np.ones((1, len(lon)))
gpr = (ann * w).sum((1, 2)) / w.sum()
gsst = np.array(json.loads((ROOT / "data" / "sst_meta.json").read_text())["global_mean_sst"])[:ny]

res = {"eras": []}
for a, b in [(1850, 1899), (1900, 1949), (1950, 1984), (1985, 2014)]:
    s = (years >= a) & (years <= b)
    res["eras"].append({"years": f"{a}-{b}", "sst_C": round(float(gsst[s].mean()), 3), "precip_mm_day": round(float(gpr[s].mean()), 4),
                        "precip_vs_1850_1899_pct": round(float(100 * (gpr[s].mean() / gpr[:50].mean() - 1)), 2)})

# ---- El Niño: DJF rain (Dec of Y + Jan–Feb of Y+1) vs DJF Niño 3.4 for the same winter label ----
land = (m["sftlf"] > 50) & (lat[:, None] > -60) & (ann[:50].mean(0) >= 0.1)
nino = json.loads((ROOT / "data" / "nino34.json").read_text())
idx = np.array(nino["nino34_djf"], dtype=float)
nyrs = np.array(nino["years"])
djf = (pr_y[:-1, 11] + pr_y[1:, 0] + pr_y[1:, 1]) / 3          # winter labelled by its December year
best = None
for shift, label in [(0, "winter labelled by December year"), (1, "winter labelled by Jan–Feb year")]:
    # align index year y with djf[y - 1850 - shift]
    ii = [k for k, y in enumerate(nyrs) if 0 <= y - 1850 - shift < djf.shape[0]]
    x = idx[ii]; Y = djf[[nyrs[k] - 1850 - shift for k in ii]]
    ok = np.isfinite(x)
    x, Y = x[ok], Y[ok]
    xs = (x - x.mean()) / x.std()
    Ys = (Y - Y.mean(0)) / Y.std(0)
    r = (xs[:, None, None] * Ys).mean(0)
    n = len(x)
    t = r * np.sqrt((n - 2) / (1 - r ** 2))
    p = 2 * stats.t.sf(np.abs(t), n - 2)
    share = float((w * land * (p < 0.01)).sum() / (w * land).sum())
    if best is None or share > best[0]:
        best = (share, label, r, p)
share, label, r, p = best
res["el_nino"] = {"alignment": label, "land_share_winter_rain_tied_to_enso_p<0.01": round(share, 3),
                  "land_share_|r|>0.4": round(float((w * land * (np.abs(r) > 0.4)).sum() / (w * land).sum()), 3)}
def at(la, lo):
    d = (lat[:, None] - la) ** 2 + ((((lon[None, :] - lo % 360) + 180) % 360 - 180) * np.cos(np.deg2rad(la))) ** 2
    d = np.where(land, d, np.inf)
    return np.unravel_index(np.argmin(d), d.shape)
res["el_nino"]["cities_r"] = {c: round(float(r[at(*ll)]), 2) for c, ll in {
    "San Diego": (32.72, -117.16), "Phoenix": (33.45, -112.07), "London": (51.51, -0.13), "Mumbai": (19.08, 72.88),
    "Jakarta": (-6.2, 106.85), "Sydney": (-33.87, 151.21), "Cape Town": (-33.92, 18.42), "Lima": (-12.05, -77.04),
    "Houston": (29.76, -95.37), "Manila": (14.6, 120.98)}.items()}

# ---- latitude bands: average-rain change, recent vs baseline ----
b, rr = years <= 1899, years >= 1985
d = 100 * (ann[rr].mean(0) / ann[b].mean(0) - 1)
pv = stats.ttest_ind(ann[b], ann[rr], axis=0, equal_var=False).pvalue
bands = []
for lo_, hi_ in [(-60, -30), (-30, -10), (-10, 10), (10, 30), (30, 50), (50, 90)]:
    sel = land & (lat[:, None] >= lo_) & (lat[:, None] < hi_)
    ww = w * sel
    bands.append({"lat": f"{lo_}..{hi_}", "avg_change_pct_area_mean": round(float((d * ww).sum() / ww.sum()), 1),
                  "share_sig_wetter": round(float((ww * (pv < 0.05) * (d > 0)).sum() / ww.sum()), 3),
                  "share_sig_drier": round(float((ww * (pv < 0.05) * (d < 0)).sum() / ww.sum()), 3)})
res["land_bands"] = bands
(out / "extra.json").write_text(json.dumps(res, indent=1))
print(json.dumps(res, indent=1))
