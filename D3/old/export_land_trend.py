"""
Export land-temperature data for the D3 land-trend map.

For every end year Y and every LAND grid cell, fit a straight line to annual-mean
near-surface air temperature (`tas`) over 1850..Y and save the slope (deg C / decade).
Also saves the annual-mean temperature series of every land cell (for the line chart).

Data: MIROC6 historical r5i1p1f1, Amon `tas`, plus the `sftlf` land-fraction mask.
MIROC6's native atmosphere grid is ~1.4 deg, so we interpolate onto a regular
1 x 1 degree grid (cell centres at 0.5, 1.5, ...) and keep every cell with more than 5% land (the page clips cells to the coastline).

Output (in D3/data/):
  land_trend.bin  int16 (n_trend_years, n_cells)  slope in milli-degC/decade
  land_temp.bin   int16 (n_years, n_cells)        annual-mean temp in centi-degC
  land_meta.json  years, trend_years, per-cell lat/lon

Run from the project root:  python3 D3/export_land_trend.py
Needs: xarray, zarr, gcsfs, pandas, numpy, scipy
"""
import json
from pathlib import Path

import gcsfs
import numpy as np
import pandas as pd
import xarray as xr

MIN_YEARS = 10  # first trend uses 1850..1859; fewer points gives wild slopes

OUT = Path(__file__).parent / "data"
OUT.mkdir(exist_ok=True)

# Find the zarr stores through the public Pangeo CMIP6 catalogue (no hard-coded versions).
cat = pd.read_csv("https://storage.googleapis.com/cmip6/pangeo-cmip6.csv")
tas_store = cat[(cat.source_id == "MIROC6") & (cat.experiment_id == "historical")
                & (cat.member_id == "r5i1p1f1") & (cat.table_id == "Amon")
                & (cat.variable_id == "tas")].zstore.iloc[0]
lf_store = cat[(cat.source_id == "MIROC6") & (cat.variable_id == "sftlf")].zstore.iloc[0]

fs = gcsfs.GCSFileSystem(token="anon")
open_ = lambda s: xr.open_zarr(fs.get_mapper(s), consolidated=True)

print("loading tas ...")
tas = open_(tas_store).tas.groupby("time.year").mean("time").load() - 273.15  # deg C
sftlf = open_(lf_store).sftlf.load()                                          # percent

lon = np.arange(-179.5, 180, 1.0)
lat = np.arange(-89.5, 90, 1.0)


def to_grid(da):
    """Shift longitudes to -180..180 and interpolate onto the 1-degree grid."""
    da = da.assign_coords(lon=((da.lon + 180) % 360) - 180).sortby("lon")
    return da.interp(lon=lon, lat=lat, kwargs={"fill_value": "extrapolate"})


tas_g = to_grid(tas)
land = (to_grid(sftlf).values > 5)                 # (180, 360) boolean

years = tas_g.year.values.astype(int)                # 1850..2014
v = tas_g.values[:, land].astype(np.float64)         # (T, N land cells)
T, N = v.shape
ii, jj = np.nonzero(land)
print(f"{T} years, {N} land cells")

# Running least-squares slope for every end index k (cumulative sums).
t = (years - years[0])[:, None].astype(float)
n = np.arange(1, T + 1)[:, None].astype(float)
St, Stt = np.cumsum(t, 0), np.cumsum(t**2, 0)
Sy, Sty = np.cumsum(v, 0), np.cumsum(t * v, 0)
with np.errstate(invalid="ignore", divide="ignore"):
    slope = (n * Sty - St * Sy) / (n * Stt - St**2)  # deg C / year
slope = slope[MIN_YEARS - 1:] * 10                   # deg C / decade
trend_years = years[MIN_YEARS - 1:]

np.clip(np.round(slope * 1000), -32767, 32767).astype("<i2").tofile(OUT / "land_trend.bin")
np.clip(np.round(v * 100), -32767, 32767).astype("<i2").tofile(OUT / "land_temp.bin")

meta = {
    "source": "MIROC6 historical r5i1p1f1, tas (annual mean), regridded to 1 deg, land fraction > 5%, clipped to coastlines in the page",
    "years": years.tolist(),
    "trend_years": trend_years.tolist(),
    "lat": lat[ii].tolist(),
    "lon": lon[jj].tolist(),
    "trend_scale": 1000,
    "temp_scale": 100,
}
(OUT / "land_meta.json").write_text(json.dumps(meta))
print("done:", [round(p.stat().st_size / 1e6, 1) for p in OUT.glob("land_*.bin")], "MB")