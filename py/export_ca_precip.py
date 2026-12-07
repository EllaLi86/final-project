"""
Export California winter (Dec-Feb) precipitation for the California map.

Data: MIROC6 historical r5i1p1f1, monthly `pr` (precipitation flux, kg m-2 s-1), found through the
public Pangeo CMIP6 catalogue (same approach as export_land_trend.py).

For each winter Y we sum Dec(Y) + Jan(Y+1) + Feb(Y+1) into millimetres per winter, on the model's own
grid (about 1.4 degrees, so California is only a handful of cells). Winter Y is labelled by its December
year, the same convention as data/nino34.json, so the two files line up year for year.

Output: data/ca_precip.json
  lat, lon  cell centres (lon in -180..180), years, pr = one flat row per winter (lat-major), mm per winter

Run from the project root:  python3 export_ca_precip.py
Needs: xarray, zarr, gcsfs, pandas, numpy
"""
import json
from pathlib import Path

import gcsfs
import numpy as np
import pandas as pd
import xarray as xr

DATA = Path("data")
DATA.mkdir(exist_ok=True)
LAT = (30.0, 45.0)      # padded box around California (deg N)
LON = (232.0, 250.0)    # deg E, i.e. 128W..110W

cat = pd.read_csv("https://storage.googleapis.com/cmip6/pangeo-cmip6.csv")
store = cat[(cat.source_id == "MIROC6") & (cat.experiment_id == "historical")
            & (cat.member_id == "r5i1p1f1") & (cat.table_id == "Amon")
            & (cat.variable_id == "pr")].zstore.iloc[0]
print("opening", store)
ds = xr.open_zarr(gcsfs.GCSFileSystem(token="anon").get_mapper(store), consolidated=True)

pr = ds.pr.sortby("lat").sortby("lon").sel(lat=slice(*LAT), lon=slice(*LON)).transpose("time", "lat", "lon")
print("loading", dict(pr.sizes), "...")
pr = pr.load()

mm = (pr * 86400 * pr.time.dt.days_in_month).values            # kg m-2 s-1 -> mm per month
month = pr.time.dt.month.values
year = pr.time.dt.year.values
winter = np.where(month <= 2, year - 1, year)                   # Jan/Feb belong to the winter that began the December before
in_djf = np.isin(month, [12, 1, 2])

years_out, rows = [], []
for y in np.unique(winter[in_djf]):
    m = in_djf & (winter == y)
    if m.sum() != 3:                                            # skip incomplete winters (1849, 2014)
        continue
    years_out.append(int(y))
    rows.append(np.round(mm[m].sum(axis=0), 1).reshape(-1).tolist())

lon = pr.lon.values
out = {
    "lat": np.round(pr.lat.values, 3).tolist(),
    "lon": np.round(np.where(lon > 180, lon - 360, lon), 3).tolist(),
    "years": years_out,
    "pr": rows,
    "note": "Dec-Feb precipitation, mm per winter, MIROC6 historical r5i1p1f1; winter Y = Dec(Y) with Jan-Feb(Y+1).",
}
(DATA / "ca_precip.json").write_text(json.dumps(out))
print("wrote data/ca_precip.json:", len(years_out), "winters,", len(out["lat"]), "x", len(out["lon"]), "cells")