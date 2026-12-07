const root=document.querySelector('#warming-precip-map');
async function init(){
 const dataUrl = new URL('../data/warming_precip.json', import.meta.url);
 const data=await d3.json(dataUrl.href).catch(e=>{throw new Error('Could not fetch '+dataUrl.href+' ('+e.message+')');});
 if(!Array.isArray(data.cells)||!data.cells.length) throw new Error('Invalid precipitation JSON: missing cells');
 const world=await d3.json('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json').catch(()=>null);
 const object=world?.objects?.land ?? world?.objects?.countries;
 const land=object && globalThis.topojson ? globalThis.topojson.feature(world,object) : null;
 const W=900,H=520, projection=d3.geoMercator().center([-117.16,32.72]).scale(2400).translate([W/2,H/2]), path=d3.geoPath(projection);
 const svg=d3.select(root.querySelector('svg')).attr('viewBox',`0 0 ${W} ${H}`), g=svg.append('g');
 const colors=[['#c4cbd8','#c9ad87','#b97638'],['#d5dfe1','#a9b5a0','#7e9270'],['#b8d9df','#65b4b2','#197e79']];
 const thresholds=d3.quantileSorted(data.cells.map(d=>d.warming).sort(d3.ascending),1/3), upper=d3.quantileSorted(data.cells.map(d=>d.warming).sort(d3.ascending),2/3);
 const rainCut=1; const col=d=>d.warming<thresholds?0:d.warming<upper?1:2; const row=d=>d.rain< -rainCut?0:d.rain>rainCut?2:1;
 if(land)g.append('path').datum(land).attr('d',path).attr('fill','#e4e5df').attr('stroke','#657681').attr('stroke-width',.7);
 const info=root.querySelector('.wp-info');
 const show=d=>{info.textContent=`${d.lat.toFixed(2)}°N, ${Math.abs(d.lon).toFixed(2)}°W · Land warming ${d.warming.toFixed(3)} °C/decade · Winter precipitation ${d.rain.toFixed(2)} mm/decade · ${d.n} temperature cells`;};
 g.selectAll('rect.wp-cell').data(data.cells).join('rect').attr('class','wp-cell').attr('x',d=>projection([d.lon-data.dx/2,d.lat+data.dy/2])[0]).attr('y',d=>projection([d.lon,d.lat+data.dy/2])[1]).attr('width',d=>projection([d.lon+data.dx/2,d.lat])[0]-projection([d.lon-data.dx/2,d.lat])[0]).attr('height',d=>projection([d.lon,d.lat-data.dy/2])[1]-projection([d.lon,d.lat+data.dy/2])[1]).attr('fill',d=>colors[row(d)][col(d)]).attr('fill-opacity',.8).attr('stroke','#fff').attr('stroke-width',.5).attr('tabindex',0).on('pointerenter focus click',(_,d)=>show(d)).append('title').text(d=>`${d.warming} °C/decade; ${d.rain} mm/decade`);
 const sd=projection([-117.16,32.72]); const marker=g.append('g').attr('transform',`translate(${sd})`).attr('pointer-events','none'); marker.append('circle').attr('r',4).attr('fill','#172d38').attr('stroke','white');marker.append('text').attr('x',8).attr('y',-7).attr('font-size',13).attr('fill','#172d38').text('San Diego');
 const zoom=d3.zoom().scaleExtent([.12,8]).on('zoom',e=>g.attr('transform',e.transform)); svg.call(zoom); root.querySelector('.wp-reset').onclick=()=>svg.transition().duration(350).call(zoom.transform,d3.zoomIdentity); root.querySelector('.wp-in').onclick=()=>svg.transition().duration(200).call(zoom.scaleBy,1.5);root.querySelector('.wp-out').onclick=()=>svg.transition().duration(200).call(zoom.scaleBy,1/1.5);
 const legend=root.querySelector('.wp-legend'); for(let r=2;r>=0;r--){const label=document.createElement('span');label.textContent=['Drier','Near neutral','Wetter'][r];legend.append(label);for(let c=0;c<3;c++){const s=document.createElement('span');s.style.background=colors[r][c];s.title=`${label.textContent}, ${['lower','middle','higher'][c]} warming`;legend.append(s);}} root.querySelector('.wp-thresholds').textContent=`Warming groups: below ${thresholds.toFixed(3)}, ${thresholds.toFixed(3)}–${upper.toFixed(3)}, above ${upper.toFixed(3)} °C/decade. Near-neutral rain: ±1 mm/decade.`;
}
init().catch(e=>{root.querySelector('.wp-info').textContent='Map initialization failed: '+e.message;});
