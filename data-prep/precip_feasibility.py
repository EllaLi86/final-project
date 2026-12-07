"""
Feasibility check for a "drier but stormier" precipitation story (analysis only; writes nothing the site uses).

Data: MIROC6 historical r5i1p1f1 (same run as the rest of the site), read anonymously from the public
Pangeo CMIP6 store on Google Cloud (same source as py/export_*.py):
  Amon pr   monthly precipitation, kg m-2 s-1, 1850-2014, native T85 grid (128 x 256, ~1.4°)   ~0.21 GB
  day  pr   daily precipitation, same grid                                                     ~6.6 GB (stage "daily")
  Amon tas  monthly near-surface air temperature (for land warming per city)                   ~0.16 GB
  fx sftlf  land fraction (%)
  data/sst_meta.json  global_mean_sst (annual, °C) already exported from Omon tos

Usage (from the project root):
  python3 data-prep/precip_feasibility.py fetch   CACHE_DIR            # monthly pr + tas + land mask (~0.4 GB)
  python3 data-prep/precip_feasibility.py daily   CACHE_DIR            # yearly max daily pr, one year at a time
  python3 data-prep/precip_feasibility.py analyze CACHE_DIR OUT_DIR    # numbers (summary.json) + 3 PNGs

Periods: baseline 1850-1899, recent 1985-2014.
"Average rain" = annual-mean precipitation. "Heaviest rain" = each year's maximum, averaged over the period:
  Rx1day (wettest day of the year) when the daily stage has been run; otherwise the wettest month.
"""
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
BASE = "gs://cmip6/CMIP6/CMIP/MIROC/MIROC6/historical/r5i1p1f1/"
STORES = {
    "pr_mon": BASE + "Amon/pr/gn/v20181212/",
    "pr_day": BASE + "day/pr/gn/v20191016/",
    "tas_mon": BASE + "Amon/tas/gn/v20181212/",
}
B0, B1, R0, R1 = 1850, 1899, 1985, 2014
MM_DAY = 86400.0                        # kg m-2 s-1 -> mm/day


def open_store(url):
    import gcsfs
    import xarray as xr
    return xr.open_zarr(gcsfs.GCSFileSystem(token="anon").get_mapper(url), consolidated=True)


def fetch(cache):
    import gcsfs
    import pandas as pd
    import xarray as xr
    cache.mkdir(parents=True, exist_ok=True)
    out = {}
    for key, var in [("pr_mon", "pr"), ("tas_mon", "tas")]:
        print("loading", key, "...", flush=True)
        da = open_store(STORES[key])[var].load()
        out[key] = da.values.astype("float32")
        out["lat"], out["lon"] = da.lat.values, da.lon.values
        out["years"] = da.time.dt.year.values
    cat = pd.read_csv("https://storage.googleapis.com/cmip6/pangeo-cmip6.csv")
    st = cat[(cat.source_id == "MIROC6") & (cat.variable_id == "sftlf") & (cat.member_id == "r5i1p1f1")].zstore.iloc[0]
    lf = xr.open_zarr(gcsfs.GCSFileSystem(token="anon").get_mapper(st), consolidated=True).sftlf.load()
    out["sftlf"] = lf.values.astype("float32")
    np.savez_compressed(cache / "monthly.npz", **out)
    print("saved", cache / "monthly.npz")


def daily(cache):
    ds = open_store(STORES["pr_day"])
    years = np.unique(ds.time.dt.year.values)
    path = cache / "rx1day.npy"
    done = np.load(path) if path.exists() else np.full((len(years), ds.sizes["lat"], ds.sizes["lon"]), np.nan, "float32")
    for i, y in enumerate(years):
        if np.isfinite(done[i]).all():
            continue
        done[i] = ds.pr.sel(time=str(y)).max("time").values * MM_DAY
        np.save(path, done)                                   # resumable
        print("rx1day", y, flush=True)
    print("saved", path)


def welch_p(a, b):
    """Two-sided Welch t-test along axis 0, normal approximation (fine for n = 50 vs 30)."""
    from scipy import stats
    return stats.ttest_ind(a, b, axis=0, equal_var=False).pvalue


def analyze(cache, out):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    out.mkdir(parents=True, exist_ok=True)
    m = np.load(cache / "monthly.npz")
    lat, lon, yrs_m = m["lat"], m["lon"], m["years"]
    pr = m["pr_mon"] * MM_DAY                                   # (months, lat, lon) mm/day
    tas = m["tas_mon"] - 273.15
    years = np.arange(yrs_m.min(), yrs_m.max() + 1)
    ny = len(years)
    pr_y = pr.reshape(ny, 12, *pr.shape[1:])
    ann = pr_y.mean(1)                                         # annual mean, mm/day
    wetmon = pr_y.max(1)                                       # wettest month, mm/day
    tas_y = tas.reshape(ny, 12, *tas.shape[1:]).mean(1)
    rx_path = cache / "rx1day.npy"
    rx = np.load(rx_path) if rx_path.exists() else None
    have_daily = rx is not None and np.isfinite(rx).all()
    heavy = rx if have_daily else wetmon
    heavy_name = "Rx1day (wettest day of each year)" if have_daily else "wettest month of each year"

    b = (years >= B0) & (years <= B1)
    r = (years >= R0) & (years <= R1)
    w2d = np.cos(np.deg2rad(lat))[:, None] * np.ones((1, len(lon)))

    # ---------- 1. global link: global-mean SST vs global-mean precipitation ----------
    sm = json.loads((ROOT / "data" / "sst_meta.json").read_text())
    gsst = np.array(sm["global_mean_sst"])[: ny]
    gpr = (ann * w2d).sum((1, 2)) / w2d.sum()
    corr = float(np.corrcoef(gsst, gpr)[0, 1])
    slope = np.polyfit(gsst, gpr, 1)[0]
    pct_per_c_reg = float(100 * slope / gpr[b].mean())
    dsst = gsst[r].mean() - gsst[b].mean()
    dpr_pct = 100 * (gpr[r].mean() / gpr[b].mean() - 1)
    # detrended (year-to-year) link: residuals from a 31-yr running mean
    def hp(x, k=31):
        pad = np.pad(x, k // 2, mode="edge")
        return x - np.convolve(pad, np.ones(k) / k, mode="valid")
    corr_dt = float(np.corrcoef(hp(gsst), hp(gpr))[0, 1])
    slope_dt = float(100 * np.polyfit(hp(gsst), hp(gpr), 1)[0] / gpr[b].mean())

    # ---------- 2-4. per land cell ----------
    land = m["sftlf"] > 50
    notant = lat[:, None] > -60
    clim_b = ann[b].mean(0)
    keep = land & notant & (clim_b >= 0.1)
    n_land = int((land & notant).sum())
    excl_ant = int((land & ~notant).sum())
    excl_dry = int((land & notant & (clim_b < 0.1)).sum())
    d_avg = 100 * (ann[r].mean(0) / ann[b].mean(0) - 1)
    d_heavy = 100 * (heavy[r].mean(0) / heavy[b].mean(0) - 1)
    d_tas = tas_y[r].mean(0) - tas_y[b].mean(0)
    p_avg, p_heavy = welch_p(ann[b], ann[r]), welch_p(heavy[b], heavy[r])
    # alternative noise yardstick: SD of 30-yr means ≈ SD(annual, baseline) / sqrt(30)
    sd30_avg = 100 * ann[b].std(0, ddof=1) / np.sqrt(30) / ann[b].mean(0)
    sd30_heavy = 100 * heavy[b].std(0, ddof=1) / np.sqrt(30) / heavy[b].mean(0)

    wetter, stormier = d_avg > 0, d_heavy > 0
    groups = {
        "wetter+stormier": wetter & stormier, "wetter+calmer": wetter & ~stormier,
        "drier+stormier": ~wetter & stormier, "drier+calmer": ~wetter & ~stormier,
    }
    W = w2d * keep
    share = {k: float((W * g).sum() / W.sum()) for k, g in groups.items()}
    rob_t = (p_avg < 0.05) & (p_heavy < 0.05)
    rob_sd = (np.abs(d_avg) > sd30_avg) & (np.abs(d_heavy) > sd30_heavy)
    def robust_share(mask):
        Wr = W * mask
        return {"land_area_share_robust": float(Wr.sum() / W.sum()),
                "groups_among_robust": {k: float((Wr * g).sum() / Wr.sum()) for k, g in groups.items()},
                "groups_as_share_of_all_land": {k: float((Wr * g).sum() / W.sum()) for k, g in groups.items()}}
    either_t = (p_avg < 0.05) | (p_heavy < 0.05)
    sig_heavy_up = float((W * ((p_heavy < 0.05) & stormier)).sum() / W.sum())
    sig_heavy_dn = float((W * ((p_heavy < 0.05) & ~stormier)).sum() / W.sum())
    sig_avg_up = float((W * ((p_avg < 0.05) & wetter)).sum() / W.sum())
    sig_avg_dn = float((W * ((p_avg < 0.05) & ~wetter)).sum() / W.sum())
    # how often heaviest rain rises faster than average rain (the "intensification" signal)
    faster = float((W * (d_heavy > d_avg)).sum() / W.sum())

    # ---------- 5. cities ----------
    cities = {"San Diego": (32.72, -117.16), "Phoenix": (33.45, -112.07), "London": (51.51, -0.13),
              "Mumbai": (19.08, 72.88), "Jakarta": (-6.2, 106.85), "Sydney": (-33.87, 151.21),
              "Cape Town": (-33.92, 18.42)}
    allc = json.loads((ROOT / "data" / "cities.json").read_text())
    def cell_of(la, lo, need_land=True):
        lo360 = lo % 360
        dist = (lat[:, None] - la) ** 2 + (((lon[None, :] - lo360 + 180) % 360 - 180) * np.cos(np.deg2rad(la))) ** 2
        if need_land:
            dist = np.where(keep, dist, np.inf)
        j, i = np.unravel_index(np.argmin(dist), dist.shape)
        return j, i
    def group_of(j, i):
        return next(k for k, g in groups.items() if g[j, i])
    def city_row(name, la, lo):
        j, i = cell_of(la, lo)
        return {"city": name, "cell": [round(float(lat[j]), 2), round(float((lon[i] + 180) % 360 - 180), 2)],
                "land_warming_C": round(float(d_tas[j, i]), 2), "avg_rain_change_pct": round(float(d_avg[j, i]), 1),
                "heaviest_rain_change_pct": round(float(d_heavy[j, i]), 1), "group": group_of(j, i),
                "avg_p": round(float(p_avg[j, i]), 3), "heavy_p": round(float(p_heavy[j, i]), 3),
                "robust_both": bool(rob_t[j, i]), "baseline_rain_mm_day": round(float(clim_b[j, i]), 2)}
    named = [city_row(n, *ll) for n, ll in cities.items()]
    # well-known examples per group from the 400 largest cities, one per grid cell, largest first
    examples = {k: [] for k in groups}
    seen = set()
    for name, country, la, lo, pop in allc[:400]:
        j, i = cell_of(la, lo)
        if (j, i) in seen or not keep[j, i]:
            continue
        seen.add((j, i))
        g = group_of(j, i)
        if len(examples[g]) < 12:
            row = city_row(f"{name}, {country}", la, lo)
            examples[g].append(row)

    # ---------- 6. plots ----------
    import matplotlib.colors as mcolors
    colors = {"wetter+stormier": "#2c7bb6", "wetter+calmer": "#abd9e9", "drier+stormier": "#d7191c", "drier+calmer": "#fdae61"}
    gidx = np.full(keep.shape, np.nan)
    for n, (k, g) in enumerate(groups.items()):
        gidx[keep & g] = n
    lon180 = (lon + 180) % 360 - 180
    order = np.argsort(lon180)
    fig, ax = plt.subplots(figsize=(12, 6))
    cmap = mcolors.ListedColormap(list(colors.values()))
    ax.pcolormesh(lon180[order], lat, gidx[:, order], cmap=cmap, vmin=-0.5, vmax=3.5, shading="nearest")
    hatch = np.where(keep & ~rob_t, 1.0, np.nan)
    ax.pcolormesh(lon180[order], lat, hatch[:, order], cmap=mcolors.ListedColormap(["white"]), alpha=0.45, shading="nearest")
    ax.contour(lon180[order], lat, land[:, order].astype(float), levels=[0.5], colors="#555", linewidths=0.4)
    for row in named:
        ax.plot(row["cell"][1], row["cell"][0], "k.", ms=4)
        ax.text(row["cell"][1] + 1.5, row["cell"][0] + 1, row["city"], fontsize=8)
    from matplotlib.patches import Patch
    ax.legend([Patch(color=c) for c in colors.values()] + [Patch(color="white", alpha=0.6, ec="#999")],
              [f"{k} ({100*share[k]:.0f}% of land)" for k in colors] + ["washed out = not significant (p≥0.05 on avg or heaviest)"],
              loc="lower left", fontsize=8)
    ax.set_title(f"MIROC6 r5i1p1f1: rain change {R0}–{R1} vs {B0}–{B1}. Heaviest rain = {heavy_name}")
    ax.set_xlim(-180, 180); ax.set_ylim(-60, 85)
    fig.tight_layout(); fig.savefig(out / "groups_map.png", dpi=130); plt.close(fig)

    fig, ax = plt.subplots(figsize=(7, 6))
    sel = keep
    ax.scatter(d_avg[sel], d_heavy[sel], s=4, c=np.where(rob_t[sel], "#222", "#bbb"), alpha=0.6, linewidths=0)
    ax.axhline(0, c="k", lw=0.6); ax.axvline(0, c="k", lw=0.6)
    lim = np.nanpercentile(np.abs(np.r_[d_avg[sel], d_heavy[sel]]), 99)
    ax.plot([-lim, lim], [-lim, lim], ls=":", c="#888", lw=0.8)
    ax.set_xlim(-lim, lim); ax.set_ylim(-lim, lim)
    ax.set_xlabel(f"Average rain change, % ({R0}–{R1} vs {B0}–{B1})")
    ax.set_ylabel(f"Heaviest rain change, % ({heavy_name})")
    for q, (x, y) in {"drier + stormier": (-0.95, 0.9), "wetter + stormier": (0.45, 0.9),
                      "drier + calmer": (-0.95, -0.95), "wetter + calmer": (0.45, -0.95)}.items():
        ax.text(x * lim, y * lim, q, fontsize=9, color="#555")
    ax.set_title("One dot per land grid cell (dark = both changes significant)", fontsize=10)
    fig.tight_layout(); fig.savefig(out / "avg_vs_heaviest_scatter.png", dpi=130); plt.close(fig)

    fig, ax = plt.subplots(figsize=(7, 5))
    sc = ax.scatter(gsst, gpr, c=years, cmap="viridis", s=12)
    xx = np.linspace(gsst.min(), gsst.max(), 10)
    ax.plot(xx, np.polyval(np.polyfit(gsst, gpr, 1), xx), c="k", lw=1)
    fig.colorbar(sc, label="year")
    ax.set_xlabel("Global-mean SST (°C)"); ax.set_ylabel("Global-mean precipitation (mm/day)")
    ax.set_title(f"r = {corr:.2f}; slope ≈ {pct_per_c_reg:+.1f}% per °C (year-to-year: r = {corr_dt:.2f}, {slope_dt:+.1f}%/°C)", fontsize=10)
    fig.tight_layout(); fig.savefig(out / "global_sst_vs_precip.png", dpi=130); plt.close(fig)

    summary = {
        "heaviest_rain_metric": heavy_name,
        "global_link": {"corr_annual": round(corr, 3), "pct_per_C_regression": round(pct_per_c_reg, 2),
                        "corr_detrended": round(corr_dt, 3), "pct_per_C_detrended": round(slope_dt, 2),
                        "sst_change_C": round(float(dsst), 3), "precip_change_pct": round(float(dpr_pct), 2),
                        "pct_per_C_period_diff": round(float(dpr_pct / dsst), 2),
                        "global_precip_baseline_mm_day": round(float(gpr[b].mean()), 3)},
        "cells": {"land_cells_excl_antarctica": n_land, "excluded_antarctica": excl_ant,
                  "excluded_dry_lt_0.1mm_day": excl_dry, "analysed": int(keep.sum())},
        "group_share_of_land_area": share,
        "robust_ttest_both_p<0.05": robust_share(rob_t),
        "robust_sd30_both": robust_share(rob_sd),
        "share_land_either_change_significant": float((W * either_t).sum() / W.sum()),
        "significant_only": {"heaviest_up": sig_heavy_up, "heaviest_down": sig_heavy_dn, "avg_up": sig_avg_up, "avg_down": sig_avg_dn},
        "share_land_heaviest_rises_faster_than_average": faster,
        "median_change_pct": {"avg": float(np.median(d_avg[keep])), "heaviest": float(np.median(d_heavy[keep]))},
        "named_cities": named, "examples_by_group": examples,
    }
    (out / "summary.json").write_text(json.dumps(summary, indent=1))
    print(json.dumps({k: v for k, v in summary.items() if k not in ("examples_by_group",)}, indent=1))


if __name__ == "__main__":
    stage, cache = sys.argv[1], Path(sys.argv[2])
    {"fetch": lambda: fetch(cache), "daily": lambda: daily(cache),
     "analyze": lambda: analyze(cache, Path(sys.argv[3]))}[stage]()
