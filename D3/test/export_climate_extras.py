"""
Export El Nino (Nino 3.4) and San Diego series from MIROC6 historical r5i1p1f1,
using the same Pangeo catalogue approach as export_land_trend.py.

Output (in D3/data/): extras.json
  nino34.oni            monthly Nino 3.4 anomaly (deg C), detrended, 3-month smoothed
  san_diego.tas_annual  annual-mean air temperature (deg C) of the nearest atmosphere cell
  san_diego.tos_annual  annual-mean SST (deg C) of the nearest ocean cell
  san_diego.pr_annual   annual-mean precipitation (mm/day)
  san_diego.pr_djf      winter (Dec-Feb) precipitation (mm/day), one value per year
  nino34.djf            winter (Dec-Feb) Nino 3.4 anomaly, one value per year
  san_diego.pr_monthly  month-by-month mean rain (mm/day) for 1850-1899 vs 1965-2014

Run from the project root:  python3 D3/export_climate_extras.py
NOT TESTED against the live catalogue. Check the printed cell locations before using them.
"""
import json
from pathlib import Path

import gcsfs
import numpy as np
import pandas as pd
import xarray as xr

OUT = Path(__file__).parent / "data"
OUT.mkdir(exist_ok=True)
SRC, EXP, MEMBER = "MIROC6", "historical", "r5i1p1f1"
SD_LAT, SD_LON = 32.7, -117.2  # San Diego

cat = pd.read_csv("https://storage.googleapis.com/cmip6/pangeo-cmip6.csv")
fs = gcsfs.GCSFileSystem(token="anon")


def load(var, table):
    q = cat[(cat.source_id == SRC) & (cat.experiment_id == EXP) & (cat.member_id == MEMBER)
            & (cat.table_id == table) & (cat.variable_id == var)]
    return xr.open_zarr(fs.get_mapper(q.zstore.iloc[0]), consolidated=True)[var]


def annual(da):
    return da.groupby("time.year").mean("time")


def series(da, nd=2):
    return [None if np.isnan(x) else round(float(x), nd) for x in da.values]


YEARS = np.arange(1850, 2015)


def winter(da):
    """Dec-Jan-Feb mean per winter. Winter Y = Dec(Y-1) + Jan(Y) + Feb(Y); 1850 uses Jan-Feb only."""
    sel = da.where(da.time.dt.month.isin([12, 1, 2]), drop=True)
    wy = (sel.time.dt.year + (sel.time.dt.month == 12)).rename("year")
    return sel.groupby(wy).mean("time").reindex(year=YEARS)


# ---- Nino 3.4 from SST (5N-5S, 170W-120W) -------------------------------------------
tos = load("tos", "Omon")
lat = tos["latitude"] if "latitude" in tos.coords else tos["lat"]
lon = tos["longitude"] if "longitude" in tos.coords else tos["lon"]
box = (lat >= -5) & (lat <= 5) & ((lon % 360) >= 190) & ((lon % 360) <= 240)
space = [d for d in tos.dims if d != "time"]
nino = tos.where(box).mean(space).load()  # near the equator, cell areas are similar, so no area weights

anom = nino.groupby("time.month") - nino.groupby("time.month").mean("time")
# Remove the long-term warming (31-year rolling mean). Without this, late years look like
# permanent El Nino because the whole ocean has warmed.
anom = anom - anom.rolling(time=372, center=True, min_periods=120).mean()
oni = anom.rolling(time=3, center=True, min_periods=3).mean()  # El Nino ~ >= +0.5, La Nina ~ <= -0.5
start = nino.time.values[0]
nino_w = winter(oni)  # winter Nino 3.4, one value per year

# ---- San Diego: atmosphere cell (tas, pr) --------------------------------------------
tas = load("tas", "Amon").sel(lat=SD_LAT, lon=SD_LON % 360, method="nearest")
pr = load("pr", "Amon").sel(lat=SD_LAT, lon=SD_LON % 360, method="nearest") * 86400  # mm/day
print("atmosphere cell lat/lon:", float(tas.lat), float(tas.lon))
tas_a = annual(tas).load() - 273.15
pr_a = annual(pr).load()
pr_w = winter(pr.load())  # winter rainfall, for the El Nino scatter
pr_m = {}
for name, (y0, y1) in {"1850-1899": (1850, 1899), "1965-2014": (1965, 2014)}.items():
    sub = pr.sel(time=slice(str(y0), str(y1))).load()
    pr_m[name] = series(sub.groupby("time.month").mean("time"), 3)

# ---- San Diego: nearest ocean cell (curvilinear grid, so search by distance) ---------
d = ((lat - SD_LAT) ** 2 + ((((lon + 180) % 360) - 180) - SD_LON) ** 2).load()
idx = np.unravel_index(int(d.argmin()), d.shape)
cell = tos.isel({d.dims[0]: idx[0], d.dims[1]: idx[1]})
print("ocean cell lat/lon:", float(lat.values[idx]), float(((lon.values[idx] + 180) % 360) - 180))
tos_a = annual(cell).load()
# MIROC6 tos is usually already in deg C; if values look like ~290, subtract 273.15.

out = {
    "source": f"{SRC} {EXP} {MEMBER}",
    "nino34": {"start_year": int(str(start)[:4]), "start_month": int(str(start)[5:7]),
               "oni": [None if np.isnan(x) else round(float(x), 2) for x in oni.values],
               "djf": series(nino_w)},
    "san_diego": {"years": tas_a.year.values.astype(int).tolist(),
                  "tas_annual": series(tas_a), "tos_annual": series(tos_a),
                  "pr_annual": series(pr_a, 3), "pr_djf": series(pr_w, 3), "pr_monthly": pr_m},
}
(OUT / "extras.json").write_text(json.dumps(out))
print("done:", round((OUT / "extras.json").stat().st_size / 1e3), "KB")
