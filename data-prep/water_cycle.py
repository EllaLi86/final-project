"""
Water-cycle check (analysis only): does "warmer ocean -> more evaporation -> more water vapour -> more rain"
show up in MIROC6 historical r5i1p1f1?

Global, area-weighted annual means of
  evspsbl  evaporation (incl. sublimation and transpiration), kg m-2 s-1 -> mm/day   Amon
  prw      precipitable water (total water vapour in the air column), kg m-2 = mm    Amon
  pr       precipitation, kg m-2 s-1 -> mm/day                                        Amon (cached by precip_feasibility.py)
against the annual global-mean SST already in data/sst_meta.json (Omon tos).

Reports for each variable:
  long-term: % change 1985–2014 vs 1850–1899, and that change divided by the SST change (% per °C)
  year-to-year: subtract a centred 30-year rolling mean from both series, then correlation and
                regression slope (% of the 1850–1899 mean per °C)
and saves a side-by-side detrended scatter plot.

Usage (from the project root):
  python3 data-prep/water_cycle.py fetch   CACHE_DIR           # downloads evspsbl + prw (~0.2 GB each)
  python3 data-prep/water_cycle.py analyze CACHE_DIR OUT_DIR   # needs CACHE_DIR/monthly.npz from precip_feasibility.py
  python3 data-prep/water_cycle.py export  CACHE_DIR           # writes data/water_cycle.json for the website

Detrending ("year to year"): each series minus its centred 30-year rolling mean. Near 1850 and 2014 the
window shrinks (it keeps whatever part of the 30 years exists, at least 15 years), so the first and last
~15 years are compared with a one-sided, shorter average.
"""
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CAT = "https://storage.googleapis.com/cmip6/pangeo-cmip6.csv"
VARS = ["evspsbl", "prw"]


def fetch(cache):
    import gcsfs
    import pandas as pd
    import xarray as xr
    cat = pd.read_csv(CAT)
    fs = gcsfs.GCSFileSystem(token="anon")
    out = {}
    for v in VARS:
        row = cat[(cat.source_id == "MIROC6") & (cat.experiment_id == "historical") & (cat.member_id == "r5i1p1f1")
                  & (cat.table_id == "Amon") & (cat.variable_id == v)]
        store = row.zstore.iloc[0]
        print("loading", v, "from", store, flush=True)
        da = xr.open_zarr(fs.get_mapper(store), consolidated=True)[v].load()
        w = np.cos(np.deg2rad(da.lat))
        out[v] = da.weighted(w).mean(["lat", "lon"]).groupby("time.year").mean().values   # global annual mean
        out[v + "_units"] = da.attrs.get("units", "")
        out[v + "_store"] = store
        out["years"] = np.unique(da.time.dt.year.values)
    np.savez(cache / "water_cycle_global.npz", **out)
    print("saved", cache / "water_cycle_global.npz")


def detrend(x):
    """x minus its centred 30-year rolling mean; the window shrinks at the ends (see module docstring)."""
    import pandas as pd
    return x - pd.Series(x).rolling(30, center=True, min_periods=15).mean().values


def load_series(cache):
    """years, global-mean SST (°C), and {name: (annual global mean, unit)} for evspsbl, prw, pr."""
    g = np.load(cache / "water_cycle_global.npz")
    years = g["years"]
    n = len(years)
    m = np.load(cache / "monthly.npz")
    lat = m["lat"]
    pr = (m["pr_mon"] * 86400.0).reshape(n, 12, *m["pr_mon"].shape[1:]).mean(1)
    w = np.cos(np.deg2rad(lat))[:, None] * np.ones((1, pr.shape[2]))
    series = {
        "evaporation (evspsbl)": (g["evspsbl"] * 86400.0, "mm/day"),
        "water vapour (prw)": (g["prw"], "mm"),
        "precipitation (pr)": ((pr * w).sum((1, 2)) / w.sum(), "mm/day"),
    }
    sst = np.array(json.loads((ROOT / "data" / "sst_meta.json").read_text())["global_mean_sst"])[:n]
    return years, sst, series


def stats_for(years, sst, x):
    """Long-term % change, % per °C, and year-to-year correlation / slope against SST."""
    from scipy import stats
    b, r = (years <= 1899), (years >= 1985)
    dsst = sst[r].mean() - sst[b].mean()
    base = x[b].mean()
    lt_pct = 100 * (x[r].mean() / base - 1)
    lr = stats.linregress(detrend(sst), detrend(x))
    return {"baseline_mean": float(base), "long_term_pct": float(lt_pct), "long_term_pct_per_C": float(lt_pct / dsst),
            "yty_corr": float(lr.rvalue), "yty_pct_per_C": float(100 * lr.slope / base),
            "yty_pct_per_C_95ci": float(1.96 * lr.stderr * 100 / base), "yty_p_value": float(lr.pvalue)}


def export(cache):
    """Web-ready yearly series + summary numbers -> data/water_cycle.json (read by js/water-cycle.js)."""
    years, sst, series = load_series(cache)
    b = years <= 1899
    r4 = lambda a: [round(float(v), 4) for v in a]
    keys = {"evaporation (evspsbl)": "evspsbl", "water vapour (prw)": "prw", "precipitation (pr)": "pr"}
    sst_anom = sst - sst[b].mean()
    out = {
        "source": "MIROC6 historical r5i1p1f1, global annual means (Amon evspsbl, prw, pr; Omon tos 80°S–63°N)",
        "baseline": [1850, 1899], "recent": [1985, 2014],
        "detrend_note": "detrended = value minus its centred 30-year rolling mean; the window shrinks to "
                        "15–29 years within 15 years of 1850 and 2014",
        "years": [int(y) for y in years],
        "sst": {"units": "°C vs 1850–1899", "anom": r4(sst_anom), "detrended": r4(detrend(sst_anom))},
        "summary": {"sst_change_C": round(float(sst[years >= 1985].mean() - sst[b].mean()), 4)},
    }
    det = {}
    for name, (x, unit) in series.items():
        k = keys[name]
        pct = 100 * (x / x[b].mean() - 1)                   # % anomaly vs the 1850–1899 mean
        det[k] = detrend(pct)
        out[k] = {"units": "% vs 1850–1899 mean", "anom": r4(pct), "detrended": r4(det[k])}
        out["summary"][k] = {kk: round(v, 4) for kk, v in stats_for(years, sst, x).items()}
        out["summary"][k]["baseline_mean"] = round(float(x[b].mean()), 4)
        out["summary"][k]["baseline_units"] = unit

    # Warm vs cool ocean years: the 20 years with the highest / lowest detrended SST ("warmer than
    # usual" = warmer than the 30 years around it), and each group's mean detrended % for the others
    sst_det = detrend(sst_anom)
    order = np.argsort(sst_det)
    out["groups"] = {
        "n": 20,
        **{g: {"years": sorted(int(years[i]) for i in idx), "sst_C": round(float(sst_det[idx].mean()), 4),
               **{k: round(float(det[k][idx].mean()), 4) for k in det}}
           for g, idx in (("warm", order[-20:]), ("cool", order[:20]))},
    }

    # Amount of water: global-mean precipitable water (kg/m² = mm of liquid) × Earth's surface area
    prw = series["water vapour (prw)"][0]
    area = 4 * np.pi * 6.371e6 ** 2                         # m², mean Earth radius 6371 km
    km3 = lambda kg_m2: float(kg_m2 * area / 1e12)          # 1 km³ of liquid water = 1e12 kg
    extra = km3(prw[years >= 1985].mean() - prw[b].mean())
    lake = {"name": "Lake Erie", "volume_km3": 480}         # ~480 km³ (Tahoe ~150, Superior ~12,100)
    out["water_amount"] = {
        "earth_area_m2": float(f"{area:.5g}"),
        "baseline_km3": round(km3(prw[b].mean())), "recent_km3": round(km3(prw[years >= 1985].mean())),
        "extra_km3": round(extra, 1), "lake": {**lake, "times": round(extra / lake["volume_km3"], 3)},
    }

    # Ocean warming rate (linear trend of global-mean SST) before and since 1980, °C per decade
    rate = lambda m: round(float(np.polyfit(years[m], sst[m], 1)[0] * 10), 4)
    out["sst_rate_C_per_decade"] = {"1850_1979": rate(years < 1980), "1980_2014": rate(years >= 1980)}
    path = ROOT / "data" / "water_cycle.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print("wrote", path, f"{path.stat().st_size / 1e3:.0f} kB")
    print(json.dumps(out["summary"], indent=1, ensure_ascii=False))


def analyze(cache, out):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    out.mkdir(parents=True, exist_ok=True)
    years, sst, series = load_series(cache)
    n = len(years)
    b, r = (years <= 1899), (years >= 1985)
    dsst = sst[r].mean() - sst[b].mean()
    hp = detrend
    sst_hp = hp(sst)

    res = {"sst_change_C_1985_2014_vs_1850_1899": round(float(dsst), 3), "variables": {}}
    fig, axes = plt.subplots(1, 3, figsize=(15, 4.6))
    for ax, (name, (x, unit)) in zip(axes, series.items()):
        base = x[b].mean()
        lt_pct = 100 * (x[r].mean() / base - 1)
        x_hp = hp(x)
        corr = float(np.corrcoef(sst_hp, x_hp)[0, 1])
        slope = np.polyfit(sst_hp, x_hp, 1)[0]
        yy_pct = 100 * slope / base
        # 95% interval on the year-to-year slope (lag-1 autocorrelation not modelled; residuals are near white)
        from scipy import stats
        lr = stats.linregress(sst_hp, x_hp)
        ci = 1.96 * lr.stderr * 100 / base
        res["variables"][name] = {
            "units": unit, "baseline_mean": round(float(base), 4),
            "long_term_pct_change": round(float(lt_pct), 2), "long_term_pct_per_C": round(float(lt_pct / dsst), 2),
            "yty_corr": round(corr, 3), "yty_pct_per_C": round(float(yy_pct), 2), "yty_pct_per_C_95ci": round(float(ci), 2),
            "yty_p_value": float(lr.pvalue),
        }
        ax.scatter(sst_hp, 100 * x_hp / base, c=years, cmap="viridis", s=12)
        xx = np.linspace(sst_hp.min(), sst_hp.max(), 10)
        ax.plot(xx, yy_pct * xx, c="k", lw=1)
        ax.axhline(0, c="#999", lw=0.5); ax.axvline(0, c="#999", lw=0.5)
        ax.set_xlabel("Global-mean SST, year-to-year anomaly (°C)")
        ax.set_ylabel(f"{name.split(' (')[0].capitalize()} anomaly (% of 1850–1899 mean)")
        ax.set_title(f"{name}\nr = {corr:.2f}, {yy_pct:+.1f}% per °C (long-term {lt_pct / dsst:+.1f}%/°C)", fontsize=10)
    fig.suptitle("MIROC6 historical r5i1p1f1, global annual means, each minus its centred 30-year rolling mean", fontsize=11)
    fig.tight_layout(); fig.savefig(out / "water_cycle_detrended.png", dpi=130); plt.close(fig)

    # eras, to see the mid-century dip
    eras = {}
    for a, z in [(1850, 1899), (1900, 1949), (1950, 1984), (1985, 2014)]:
        s = (years >= a) & (years <= z)
        eras[f"{a}-{z}"] = {"sst_C": round(float(sst[s].mean()), 3),
                            **{k.split(" (")[0]: round(float(100 * (v[s].mean() / v[b].mean() - 1)), 2) for k, (v, _) in series.items()}}
    res["eras_pct_vs_1850_1899"] = eras
    (out / "water_cycle.json").write_text(json.dumps(res, indent=1))
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    stage, cache = sys.argv[1], Path(sys.argv[2])
    {"fetch": lambda: fetch(cache), "analyze": lambda: analyze(cache, Path(sys.argv[3])),
     "export": lambda: export(cache)}[stage]()
