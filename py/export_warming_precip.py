import json
from pathlib import Path
import numpy as np
D=Path('data')
p=json.loads((D/'ca_precip.json').read_text()); m=json.loads((D/'land_meta.json').read_text())
a=np.fromfile(D/'land_trend.bin',dtype='<i2').reshape(len(m['trend_years']),len(m['lat']))
y=np.array(p['years']); assert y[0]==m['years'][0] and np.all(np.diff(y)==1)
t=a[m['trend_years'].index(int(y[-1]))].astype(float)/m['trend_scale']; lat=np.array(m['lat']); lon=np.array(m['lon']); pr=np.array(p['pr']); x=y-y.mean(); slopes=10*x@pr/(x@x)
dy=float(np.median(np.diff(p['lat']))); dx=float(np.median(np.diff(p['lon'])))
cells=[]
for j,la in enumerate(p['lat']):
 for i,lo in enumerate(p['lon']):
  mask=(abs(lat-la)<=dy/2)&(abs(lon-lo)<=dx/2)&(abs(t)<10)
  if not mask.any(): continue
  k=j*len(p['lon'])+i
  cells.append(dict(lat=la,lon=lo,warming=round(float(np.average(t[mask],weights=np.cos(np.deg2rad(lat[mask])))),4),rain=round(float(slopes[k]),3),n=int(mask.sum())))
(D/'warming_precip.json').write_text(json.dumps(dict(years=[int(y[0]),int(y[-1])],dx=dx,dy=dy,cells=cells)))
print(len(cells),'matched cells')
