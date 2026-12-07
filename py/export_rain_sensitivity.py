import numpy as np, json, sys
from pathlib import Path
cache=Path(sys.argv[1] if len(sys.argv)>1 else 'climate-cache')
with np.load(cache/'monthly.npz') as m, np.load(cache/'rx1day_global.npz') as r:
    years=r['years']; lat=m['lat']; lon=m['lon']
    assert np.array_equal(m['years'],np.repeat(years,12))
    assert np.allclose(lat,r['lat']) and np.allclose(lon,r['lon'])
    t=m['tas_mon'].reshape(len(years),12,len(lat),len(lon)).mean(axis=1,dtype=np.float64)
    p=r['rx1day'].astype(float)
    t-=t.mean(axis=0); p-=p.mean(axis=0)
    # Remove linear time trends to isolate year-to-year association.
    y=years-years.mean(); yy=y@y
    for a in (t,p): a-=y[:,None,None]*np.einsum('t,tij->ij',y,a)[None,:,:]/yy
    cov=(t*p).sum(axis=0); var=(t*t).sum(axis=0); pv=(p*p).sum(axis=0)
    slope=np.divide(cov,var,out=np.full_like(cov,np.nan),where=var>0)
    corr=np.divide(cov,np.sqrt(var*pv),out=np.full_like(cov,np.nan),where=(var*pv)>0)
    def pack(a): return [round(float(v),4) if np.isfinite(v) else None for v in a.ravel()]
    out=dict(lat=lat.tolist(),lon=lon.tolist(),slope=pack(slope),correlation=pack(corr),years=[int(years[0]),int(years[-1])],limit=float(np.ceil(np.nanquantile(abs(slope),.98))))
    target=Path(__file__).resolve().parent.parent/'data/rain_sensitivity.json'; target.parent.mkdir(exist_ok=True); target.write_text(json.dumps(out,separators=(',',':'),allow_nan=False)); print(target, out['limit'], np.nanmin(slope),np.nanmax(slope))
