// Standalone map: no CDN dependency. Data paths relative to this module.
const root = document.querySelector('#warming-precip-map');
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const signed = (v,n=1) => (Math.abs(v)<.5*10**-n?0:v).toLocaleString('en-US',{minimumFractionDigits:n,maximumFractionDigits:n,signDisplay:'exceptZero'});
async function load(file) {
  const r=await fetch(new URL('../data/'+file,import.meta.url));
  if(!r.ok) throw Error(`${file}: HTTP ${r.status}`);
  return r.json();
}
async function init(){
  const [d,coast]=await Promise.all([load('sst_rain_sensitivity.json'),load('world_coastlines.json')]);
  const nx=d.lon?.length,ny=d.lat?.length;
  if(!nx||!ny||d.slope?.length!==nx*ny||d.correlation?.length!==nx*ny) throw Error('Invalid sensitivity grid');
  const limit=d.limit*2;
  root.innerHTML=`<p class="wc-label">04 — LOCAL RAINFALL</p>
  <h2 id="wp-heading">How does ocean warming relate to heavy rain?</h2>
  <p class="wp-intro">Warm the ocean and explore how extreme rainfall at each location is associated with global sea surface temperature. Start in San Diego, then explore other regions.</p>
  <div class="wp-warming"><label for="wp-temp">Increase average sea surface temperature by <output id="wp-temp-out" for="wp-temp">+1.0°C</output></label>
  <input id="wp-temp" type="range" min="0" max="3" step="0.1" value="1" aria-describedby="wp-slider-note"><div class="wp-ticks"><span>0°C</span><span>+1°C</span><span>+2°C</span><span>+3°C</span></div></div>
  <p id="wp-slider-note" class="wp-small">Illustrative response using historical model associations; large slider changes extrapolate beyond observed year-to-year variability. Not a forecast.</p>
  <div class="wp-links"><button type="button" data-view="home">San Diego</button><span aria-hidden="true">·</span><button type="button" data-view="world">World view</button><span aria-hidden="true">·</span><button type="button" data-view="in" aria-label="Zoom in">+</button><button type="button" data-view="out" aria-label="Zoom out">−</button></div>
  <div class="wp-stage"><canvas tabindex="0" role="img" aria-label="Global map of estimated extreme rainfall change. Arrow keys pan, plus and minus zoom. Select a location by clicking or tapping."></canvas></div>
  <div class="wp-legend"><div class="wp-gradient"></div><div class="wp-ticks"><span>≤ −${limit}</span><span>−${limit/2}</span><span>0</span><span>+${limit/2}</span><span>≥ +${limit}</span></div><div class="wp-ticks"><span>Less intense rain</span><span>More intense rain</span></div><p>Change in annual wettest-day rainfall (mm/day)</p></div>
  <div class="wp-readout" aria-live="polite"><p class="wp-location"></p><p class="wp-response"></p><p class="wp-detail"></p></div>
  <p class="wp-small">Drag to pan · Scroll or pinch to zoom · Select a location to compare</p>
  <p class="wp-source">MIROC6 historical r5i1p1f1, ${d.years.join('–')}. Each estimate is the detrended regression slope of local annual maximum daily precipitation on global annual mean sea surface temperature (80°S–63°N), multiplied by the slider value. Color interpolation is for display only. Coastlines: Natural Earth. Historical associations do not establish causation.</p>`;
  const $=s=>root.querySelector(s), canvas=$('canvas'), ctx=canvas.getContext('2d');
  const slider=$('#wp-temp'); let warming=+slider.value;
  const colors=['#8c510a','#dfc27d','#f5f5f0','#80cdc1','#01665e'].map(s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)));
  function rgb(v){const t=clamp((v/limit+1)*2,0,4),i=Math.min(3,Math.floor(t)),f=t-i;return colors[i].map((c,j)=>Math.round(c+(colors[i+1][j]-c)*f));}
  $('.wp-gradient').style.background=`linear-gradient(to right, ${colors.map(c=>`rgb(${c.join(',')})`).join(',')})`;
  const tex=document.createElement('canvas');tex.width=2048;tex.height=1024;
  const tc=tex.getContext('2d'),im=tc.createImageData(tex.width,tex.height),field=new Float32Array(tex.width*tex.height);
  function bracket(a,v){let lo=0,hi=a.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(a[m]<=v)lo=m;else hi=m;}return lo;}
  const xinfo=Array.from({length:tex.width},(_,x)=>{const lon=(x+.5)/tex.width*360-180;const q=((lon-d.lon[0]+360)%360)/360*nx;return [Math.floor(q)%nx,q-Math.floor(q)];});
  for(let y=0;y<tex.height;y++){const lat=90-(y+.5)/tex.height*180,j=bracket(d.lat,lat),g=clamp((lat-d.lat[j])/(d.lat[j+1]-d.lat[j]),0,1);for(let x=0;x<tex.width;x++){const [i,f]=xinfo[x],ii=(i+1)%nx,a=d.slope[j*nx+i],b=d.slope[j*nx+ii],c=d.slope[(j+1)*nx+i],e=d.slope[(j+1)*nx+ii];field[y*tex.width+x]=[a,b,c,e].some(v=>v==null)?NaN:(a*(1-f)+b*f)*(1-g)+(c*(1-f)+e*f)*g;}}
  const palette=Array.from({length:2049},(_,i)=>rgb(limit*(i/1024-1)));
  function recolor(){for(let i=0;i<field.length;i++){const k=i*4,v=field[i];if(!Number.isFinite(v)){im.data[k+3]=0;continue;}const c=palette[clamp(Math.round((v*warming/limit+1)*1024),0,2048)];im.data[k]=c[0];im.data[k+1]=c[1];im.data[k+2]=c[2];im.data[k+3]=255;}tc.putImageData(im,0,0);}
  const W=1000,H=500,project=(lon,lat)=>[(lon+180)/360*W,(90-lat)/180*H],unproject=(x,y)=>[x/W*360-180,90-y/H*180];
  const sd=[-117.16,32.72];let selected=sd.slice(),selectedName='San Diego',k=5,tx=0,ty=0;
  const paths=new Path2D();for(const line of coast.lines){let prev;for(const [lon,lat] of line){const p=project(lon,lat);if(!prev||Math.abs(p[0]-prev[0])>W/2)paths.moveTo(...p);else paths.lineTo(...p);prev=p;}}
  function constrain(){tx=clamp(tx,W-W*k,0);ty=clamp(ty,H-H*k,0);}
  function home(){k=5;const p=project(...sd);tx=W/2-p[0]*k;ty=H/2-p[1]*k;constrain();selected=sd.slice();selectedName='San Diego';readout();draw();}
  function draw(){const rect=canvas.getBoundingClientRect(),ratio=Math.min(2,devicePixelRatio||1),w=Math.round(rect.width*ratio),h=Math.round(rect.height*ratio);if(!w||!h)return;if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}ctx.setTransform(w/W,0,0,h/H,0,0);ctx.clearRect(0,0,W,H);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(tex,tx,ty,W*k,H*k);ctx.save();ctx.translate(tx,ty);ctx.scale(k,k);ctx.strokeStyle='#243944';ctx.globalAlpha=.8;ctx.lineWidth=.75/k;ctx.stroke(paths);ctx.restore();
  function marker(point,label,active){const [x,y]=project(...point),xx=x*k+tx,yy=y*k+ty;if(xx<0||xx>W||yy<0||yy>H)return;ctx.beginPath();ctx.arc(xx,yy,active?4:3,0,Math.PI*2);ctx.fillStyle='#172b36';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=1.5;ctx.stroke();if(label){ctx.font=`600 14px ${getComputedStyle(root).fontFamily}`;ctx.lineWidth=3;ctx.strokeStyle='#f4f5f2';ctx.strokeText(label,xx+8,yy-8);ctx.fillStyle='#172b36';ctx.fillText(label,xx+8,yy-8);}}
  marker(sd,'San Diego',selectedName==='San Diego');if(selectedName!=='San Diego')marker(selected,'',true);}
  function getValue(point){const [lon,lat]=point,i=Math.round(((lon-d.lon[0]+360)%360)/360*nx)%nx,j0=bracket(d.lat,lat),j=Math.abs(d.lat[j0]-lat)<=Math.abs(d.lat[j0+1]-lat)?j0:j0+1,index=j*nx+i;return {s:d.slope[index],r:d.correlation[index],lat:d.lat[j],lon:((d.lon[i]+180)%360)-180};}
  function readout(){const v=getValue(selected);$('.wp-location').textContent=selectedName||`${Math.abs(v.lat).toFixed(1)}°${v.lat<0?'S':'N'}, ${Math.abs(v.lon).toFixed(1)}°${v.lon<0?'W':'E'}`;if(v.s==null){$('.wp-response').textContent='No data';$('.wp-detail').textContent='';return;}const change=v.s*warming;$('.wp-response').innerHTML=`<strong class="wp-temp-value">${signed(warming)}°C</strong> <span aria-hidden="true">→</span> <strong class="wp-rain-value ${Math.abs(change)<.05?'is-neutral':change>0?'is-wetter':'is-drier'}">${signed(change)} mm/day</strong> <span>${Math.abs(change)<.05?'change in extreme rainfall':change>0?'heavier rain':'lighter rain'}</span>`;$('.wp-detail').textContent=`Rainfall sensitivity to global SST: ${signed(v.s,2)} mm/day per °C · correlation r = ${v.r==null?'n/a':v.r.toFixed(2)} · nearest model cell`;}
  let pending=false;slider.addEventListener('input',()=>{warming=+slider.value;$('#wp-temp-out').textContent=`${signed(warming)}°C`;readout();if(!pending){pending=true;requestAnimationFrame(()=>{pending=false;recolor();draw();});}});
  function zoom(f,x=W/2,y=H/2){const next=clamp(k*f,1,12),q=next/k;tx=x-(x-tx)*q;ty=y-(y-ty)*q;k=next;constrain();draw();}
  function pos(e){const r=canvas.getBoundingClientRect();return [(e.clientX-r.left)*W/r.width,(e.clientY-r.top)*H/r.height];}
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),...pos(e));},{passive:false});
  const pointers=new Map();let moved=false,start=null;
  canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture(e.pointerId);const p=pos(e);if(!pointers.size){moved=false;start=p;}else moved=true;pointers.set(e.pointerId,p);});
  canvas.addEventListener('pointermove',e=>{const p=pos(e);if(!pointers.has(e.pointerId)){if(e.pointerType==='mouse'){selected=unproject((p[0]-tx)/k,(p[1]-ty)/k);selectedName='';readout();draw();}return;}const old=pointers.get(e.pointerId);if(pointers.size===2){const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)[1];const before=Math.hypot(old[0]-other[0],old[1]-other[1]),after=Math.hypot(p[0]-other[0],p[1]-other[1]);if(before>0)zoom(after/before,(other[0]+p[0])/2,(other[1]+p[1])/2);moved=true;}else{tx+=p[0]-old[0];ty+=p[1]-old[1];if(Math.hypot(p[0]-start[0],p[1]-start[1])>3)moved=true;constrain();draw();}pointers.set(e.pointerId,p);});
  function end(e){if(!pointers.has(e.pointerId))return;const p=pos(e);pointers.delete(e.pointerId);if(!moved&&e.type==='pointerup'){selected=unproject((p[0]-tx)/k,(p[1]-ty)/k);selectedName='';readout();draw();}if(pointers.size)start=[...pointers.values()][0];}
  canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);
  canvas.addEventListener('keydown',e=>{const actions={ArrowLeft:()=>{tx+=40},ArrowRight:()=>{tx-=40},ArrowUp:()=>{ty+=40},ArrowDown:()=>{ty-=40},'+':()=>zoom(1.5),'=':()=>zoom(1.5),'-':()=>zoom(1/1.5)};if(actions[e.key]){e.preventDefault();actions[e.key]();constrain();draw();}});
  root.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{switch(b.dataset.view){case 'home':home();break;case 'world':k=1;tx=ty=0;draw();break;case 'in':zoom(1.5);break;case 'out':zoom(1/1.5);break;}}));
  recolor();home();new ResizeObserver(draw).observe(canvas);document.fonts?.ready.then(draw);root.dataset.ready='true';
}
if(root)init().catch(e=>{console.error(e);root.textContent='Map could not load: '+e.message;});
