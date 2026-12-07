(() => {
 const dash=document.getElementById('dash');
 if(!dash) return;
 const clamp=v=>Math.max(30,Math.min(70,v));
 function bind(el,initial,apply,delta,axis){
  let value=initial, start=0, origin=0, pointer=null;
  function set(v){value=clamp(v);apply(value);el.setAttribute('aria-valuenow',Math.round(value));}
  el.addEventListener('pointerdown',e=>{if(e.button!==0)return;pointer=e.pointerId;start=axis(e);origin=value;el.setPointerCapture(pointer);e.preventDefault();});
  el.addEventListener('pointermove',e=>{if(e.pointerId===pointer)set(origin+delta(axis(e)-start));});
  for(const type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(e.pointerId===pointer)pointer=null;});
  el.addEventListener('dblclick',()=>set(initial));
  el.addEventListener('keydown',e=>{const d={ArrowLeft:-2,ArrowUp:-2,ArrowRight:2,ArrowDown:2}[e.key];if(d!==undefined){e.preventDefault();set(value+d);}else if(e.key==='Home'||e.key==='End'){e.preventDefault();set(e.key==='Home'?30:70);}else if(e.key==='Enter'){e.preventDefault();set(initial);}});
 }
 bind(dash.querySelector('.dash-divider-x'),100/2.25,v=>{dash.style.setProperty('--dash-split',v+'fr');dash.style.setProperty('--dash-rest',(100-v)+'fr');},d=>100*d/Math.max(1,dash.clientWidth-16),e=>e.clientX);
 // Rows share the right column's height as fractions, so the dashboard still fits one screen.
 const right=dash.querySelector('.dash-right');
 bind(dash.querySelector('.dash-divider-y'),50,v=>{dash.style.setProperty('--dash-top',v+'fr');dash.style.setProperty('--dash-bottom',(100-v)+'fr');},d=>100*d/Math.max(1,right.clientHeight-12),e=>e.clientY);
})();