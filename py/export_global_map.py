import numpy as np, json, sys
from pathlib import Path
cache=Path(sys.argv[1] if len(sys.argv)>1 else 'climate-cache')
m=np.load(cache/'monthly.npz'); r=np.load(cache/'rx1day_global.npz')
y=np.arange(1850,2015); lat=m['lat']; lon=m['lon']; assert np.array_equal(m['years'],np.repeat(y,12)) and np.array_equal(r['years'],y)
assert np.allclose(lat,r['lat']) and np.allclose(lon,r['lon'])
def annual(k):
 a=m[k].reshape(165,12,len(lat),len(lon)); return a.mean(axis=1,dtype=np.float64)
def trend(a):
 x=y-y.mean(); return np.einsum('t,tij->ij',x,a)/np.dot(x,x)*10
v=[trend(annual('tas_mon')),trend(annual('pr_mon')*86400),trend(r['rx1day'])]
out={'lat':lat.tolist(),'lon':lon.tolist(),'warming':np.round(v[0],5).ravel().tolist(),'mean':np.round(v[1],5).ravel().tolist(),'extreme':np.round(v[2],5).ravel().tolist()}
p=Path('data/warming_precip.json');p.parent.mkdir(exist_ok=True);p.write_text(json.dumps(out,separators=(',',':'),allow_nan=False));print(p, p.stat().st_size)
