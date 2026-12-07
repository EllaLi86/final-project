"""Run from project root: python py/export_sst_rain_sensitivity.py climate-cache"""
import json
import sys
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
cache = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / 'climate-cache')
meta = json.loads((ROOT / 'data/sst_meta.json').read_text())
with np.load(cache / 'rx1day_global.npz') as r:
    years = r['years'].astype(int)
    lat, lon = r['lat'], r['lon']
    rain = r['rx1day'].astype(float)
sst = np.asarray(meta['global_mean_sst'], dtype=float)
sst_years = np.arange(meta['start_year'], meta['start_year'] + len(sst))
assert np.array_equal(years, sst_years), 'SST and rainfall years differ'
assert rain.shape == (len(years), len(lat), len(lon))
assert np.isfinite(sst).all()
y = years - years.mean()
x = sst - sst.mean()
x -= y * (y @ x) / (y @ y)
valid = np.isfinite(rain).all(axis=0)
rain -= rain.mean(axis=0)
rain -= y[:, None, None] * np.einsum('t,tij->ij', y, rain)[None] / (y @ y)
cov = np.einsum('t,tij->ij', x, rain)
var = x @ x
pv = np.sum(rain**2, axis=0)
slope = np.where(valid, cov / var, np.nan)
corr = np.divide(cov, np.sqrt(var * pv), out=np.full_like(cov, np.nan), where=valid & (pv > 0))
def pack(a):
    return [round(float(v), 4) if np.isfinite(v) else None for v in a.ravel()]
out = dict(lat=lat.tolist(), lon=lon.tolist(), slope=pack(slope), correlation=pack(corr), years=[int(years[0]), int(years[-1])], limit=float(max(1,np.ceil(np.nanquantile(abs(slope), .98)))), predictor='Global mean sea surface temperature (80°S–63°N)', sst_anomaly_range=[float(x.min()),float(x.max())])
(ROOT / 'data/sst_rain_sensitivity.json').write_text(json.dumps(out,separators=(',',':'),allow_nan=False))
print('Valid cells:', np.isfinite(slope).sum(), 'limit:', out['limit'], 'SST detrended range:', out['sst_anomaly_range'])
