"""
Export El Nino strength (Nino 3.4) for the "does warming change El Nino?" plot.

Nino 3.4 = sea-surface-temperature anomaly averaged over 5S-5N, 170W-120W.
For every year Y we keep the December(Y)-February(Y+1) mean, the usual El Nino season.

Anomalies are measured against a MOVING 31-year average for each calendar month (centred on
the year, like NOAA's ONI). That removes the long-term warming trend from the Nino index, so
a correlation with global warming is not just "two things that both go up with time".

Data: MIROC6 historical r5i1p1f1, monthly `tos` (same store as export_sst_trend.py).
Global-mean SST per year is read from data/sst_meta.json (key global_mean_sst).

Output: data/nino34.json
Run from the project root:  python3 export_nino34.py
"""
import json
from pathlib import Path

import gcsfs
import numpy as np
import pandas as pd
import xarray as xr

DATA = Path("data")
STORE = "gs://cmip6/CMIP6/CMIP/MIROC/MIROC6/historical/r5i1p1f1/Omon/tos/gn/v20181212/"
CLIM_YEARS = 31   # length of the moving climatology window

ds = xr.open_zarr(gcsfs.GCSFileSystem(token="anon").get_mapper(STORE), consolidated=True)

# Same map fixes as the notebook: longitude = x + 60. Select the band first to keep the download small.
tos = ds.tos.sel(y=slice(-5, 5))
tos = tos.assign_coords(x=(tos.x + 60) % 360).sortby("x").sel(x=slice(190, 240))   # 170W..120W = 190E..240E
print("loading Nino 3.4 box ...", dict(tos.sizes))
w = np.cos(np.deg2rad(tos.y))
nino = tos.weighted(w).mean(["x", "y"]).load()                                      # monthly SST, deg C

years = nino.time.dt.year.values
months = nino.time.dt.month.values
yrs = np.arange(years.min(), years.max() + 1)
grid = np.full((len(yrs), 12), np.nan)              # rows = years, columns = calendar months
grid[years - yrs[0], months - 1] = nino.values

# Moving climatology per calendar month (down the years axis), then anomalies.
clim = pd.DataFrame(grid).rolling(CLIM_YEARS, center=True, min_periods=10).mean().values
anom = grid - clim

# December of year Y with January and February of Y+1; the last year has no following winter.
djf = (anom[:-1, 11] + anom[1:, 0] + anom[1:, 1]) / 3
y_out = yrs[:-1]

meta = json.loads((DATA / "sst_meta.json").read_text())
gsst = np.array(meta["global_mean_sst"], dtype=float)
g_out = gsst[y_out - meta["start_year"]]

ok = np.isfinite(djf) & np.isfinite(g_out)
out = {
    "start_year": int(y_out[ok][0]),
    "years": y_out[ok].tolist(),
    "nino34_djf": np.round(djf[ok], 3).tolist(),
    "global_sst": np.round(g_out[ok], 3).tolist(),
    "note": f"Nino 3.4 Dec-Feb anomaly vs a {CLIM_YEARS}-year moving climatology; global_sst is annual global-mean SST (deg C).",
}
(DATA / "nino34.json").write_text(json.dumps(out))
print("wrote data/nino34.json:", len(out["years"]), "winters;",
      "El Nino winters (>= +0.5):", int((djf[ok] >= 0.5).sum()))