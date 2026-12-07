"""Download global MIROC6 precipitation and air temperature.

Usage from project root:
  python data-prep/download_global_precip.py climate-cache
  python data-prep/download_global_precip.py climate-cache --daily

Monthly cache is compatible with precip_feasibility.py's pr_mon/tas_mon
arrays. Daily mode saves annual maximum daily precipitation (mm/day).
"""
import argparse
from pathlib import Path
import numpy as np
import xarray as xr
import gcsfs

BASE = 'gs://cmip6/CMIP6/CMIP/MIROC/MIROC6/historical/r5i1p1f1/'
STORES = {'pr': BASE + 'Amon/pr/gn/v20181212/',
          'tas': BASE + 'Amon/tas/gn/v20181212/',
          'daily': BASE + 'day/pr/gn/v20191016/'}

def open_store(key):
    print('Opening', STORES[key], flush=True)
    return xr.open_zarr(gcsfs.GCSFileSystem(token='anon').get_mapper(STORES[key]), consolidated=True)

def monthly(cache):
    path = cache / 'monthly.npz'
    if path.exists():
        with np.load(path) as m:
            if {'pr_mon','tas_mon','lat','lon','years'} <= set(m.files):
                if m['pr_mon'].shape == m['tas_mon'].shape == (1980, len(m['lat']), len(m['lon'])) and np.array_equal(m['years'], np.repeat(np.arange(1850,2015),12)):
                    print('Reusing', path)
                    return
        raise ValueError(f'Existing {path} is incompatible; use another cache directory.')
    with open_store('pr') as p, open_store('tas') as t:
        pr = p.pr.sel(time=slice('1850','2014')).transpose('time','lat','lon')
        tas = t.tas.sel(time=slice('1850','2014')).transpose('time','lat','lon')
        pr, tas = xr.align(pr,tas,join='exact')
        years = pr.time.dt.year.values
        if not np.array_equal(years,np.repeat(np.arange(1850,2015),12)) or not np.array_equal(pr.time.dt.month.values,np.tile(np.arange(1,13),165)):
            raise ValueError('Incomplete monthly coverage')
        print('Downloading monthly precipitation...',flush=True)
        a = pr.values.astype('float32')
        print('Downloading monthly temperature...',flush=True)
        b = tas.values.astype('float32')
        np.savez_compressed(path,pr_mon=a,tas_mon=b,lat=pr.lat.values,lon=pr.lon.values,years=years)
    print('Saved',path)

def daily(cache):
    folder=cache/'rx1day_years'; folder.mkdir(exist_ok=True)
    with open_store('daily') as ds:
        pr=ds.pr.sel(time=slice('1850','2014')).transpose('time','lat','lon')
        years=np.unique(pr.time.dt.year.values)
        if not np.array_equal(years,np.arange(1850,2015)):
            raise ValueError('Incomplete daily year coverage')
        for y in years:
            path=folder/f'{y}.npy'
            if not path.exists():
                a=pr.sel(time=str(y))
                if a.sizes['time'] != int(a.time.dt.days_in_month.groupby('time.month').first().sum()):
                    raise ValueError(f'Incomplete daily coverage in {y}')
                v=(a.max('time',skipna=False).values*86400).astype('float32')
                tmp=path.with_suffix('.tmp')
                with tmp.open('wb') as f: np.save(f,v)
                tmp.replace(path)
            print('Rx1day',y,flush=True)
        np.savez_compressed(cache/'rx1day_global.npz',years=years,lat=pr.lat.values,lon=pr.lon.values,rx1day=np.stack([np.load(folder/f'{y}.npy') for y in years]))
    print('Saved',cache/'rx1day_global.npz')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache',type=Path)
    parser.add_argument('--daily',action='store_true')
    args=parser.parse_args(); args.cache.mkdir(parents=True,exist_ok=True)
    monthly(args.cache)
    if args.daily: daily(args.cache)
