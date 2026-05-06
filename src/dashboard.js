function getHtml(graphDataStr, filesCount, symbolsCount) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CodeGraphX</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Oxanium:wght@200;300;400;500;600;700&family=JetBrains+Mono:ital,wght@0,300;0,400;0,500;1,300&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}

:root{
  --bg:#05050e;
  --bg1:#08081a;
  --glass:rgba(6,6,22,0.88);
  --glass2:rgba(255,255,255,0.03);
  --border:rgba(255,255,255,0.07);
  --border2:rgba(255,255,255,0.14);
  --text:#e2e2f8;
  --text-hi:#f6f6ff;
  --text-lo:#9090c0;
  --blue:#3b9eff;
  --violet:#9f7aea;
  --amber:#f6c244;
  --green:#34d399;
  --sidebar:272px;
  --top:50px;
}

html,body{width:100%;height:100%;overflow:hidden;background:var(--bg);color:var(--text);font-family:'Oxanium',sans-serif;-webkit-font-smoothing:antialiased}

/* ── nebula & grid ── */
#nebula{
  position:fixed;inset:0;pointer-events:none;z-index:0;
  background:
    radial-gradient(ellipse 55% 45% at 18% 28%, rgba(59,158,255,0.055) 0%, transparent 65%),
    radial-gradient(ellipse 40% 55% at 82% 72%, rgba(159,122,234,0.05) 0%, transparent 65%),
    radial-gradient(ellipse 35% 35% at 60% 20%, rgba(246,194,68,0.03) 0%, transparent 60%);
  animation:nebula-drift 40s ease-in-out infinite alternate;
}
@keyframes nebula-drift{
  from{transform:scale(1) translateX(0)}
  to  {transform:scale(1.06) translateX(-14px)}
}

#grid{
  position:fixed;inset:0;pointer-events:none;z-index:0;
  background-image:radial-gradient(circle, rgba(255,255,255,0.055) 1px, transparent 1px);
  background-size:30px 30px;
}

/* ── topbar ── */
#topbar{
  position:fixed;top:0;left:0;right:0;height:var(--top);
  display:flex;align-items:center;gap:18px;padding:0 18px;
  background:rgba(5,5,14,0.9);backdrop-filter:blur(24px);
  border-bottom:1px solid var(--border);z-index:200;
}

.logo{
  display:flex;align-items:center;gap:9px;
  font-weight:700;font-size:13px;letter-spacing:0.12em;
  text-transform:uppercase;color:var(--text-hi);flex-shrink:0;
}
.logo svg{flex-shrink:0}

.sep{width:1px;height:22px;background:var(--border);flex-shrink:0}

.stat{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--text-lo)}
.stat-val{
  font-family:'JetBrains Mono',monospace;font-size:12px;
  color:var(--text-hi);font-weight:500;
}
.dot{width:6px;height:6px;border-radius:50%;flex-shrink:0}
.dot.f{background:var(--blue);  box-shadow:0 0 7px var(--blue)}
.dot.s{background:var(--violet);box-shadow:0 0 7px var(--violet)}
.dot.e{background:var(--amber); box-shadow:0 0 7px var(--amber)}

.search-wrap{position:relative;margin-left:auto}
#search{
  background:var(--glass2);border:1px solid var(--border);
  border-radius:7px;padding:6px 12px 6px 30px;
  color:var(--text);font-family:'JetBrains Mono',monospace;font-size:11px;
  width:180px;outline:none;
  transition:border-color .2s,box-shadow .2s,width .3s ease;
}
#search::placeholder{color:var(--text-lo)}
#search:focus{
  border-color:rgba(59,158,255,.5);box-shadow:0 0 0 3px rgba(59,158,255,.1);width:230px
}
.search-ico{
  position:absolute;left:9px;top:50%;transform:translateY(-50%);
  color:var(--text-lo);pointer-events:none
}

.icon-btn{
  width:30px;height:30px;border-radius:6px;
  background:var(--glass2);border:1px solid var(--border);
  color:var(--text-lo);cursor:pointer;
  display:flex;align-items:center;justify-content:center;
  transition:background .15s,color .15s,border-color .15s;flex-shrink:0
}
.icon-btn:hover{background:rgba(255,255,255,.07);color:var(--text);border-color:var(--border2)}

/* ── sidebar ── */
#sidebar{
  position:fixed;left:0;top:var(--top);bottom:0;width:var(--sidebar);
  background:rgba(5,5,14,0.92);backdrop-filter:blur(24px);
  border-right:1px solid var(--border);
  display:flex;flex-direction:column;z-index:150;
  transition:transform .32s cubic-bezier(.4,0,.2,1);
}
#sidebar.closed{transform:translateX(-100%)}

.sb-head{
  padding:14px 16px 11px;border-bottom:1px solid var(--border);
  font-size:9px;letter-spacing:.2em;color:var(--text-lo);
  text-transform:uppercase;font-weight:600;display:flex;
  align-items:center;justify-content:space-between;
}
.sb-count{
  font-family:'JetBrains Mono',monospace;font-size:10px;
  color:var(--text-lo);letter-spacing:0;font-weight:400
}

#sb-scroll{flex:1;overflow-y:auto;padding:6px 0}
#sb-scroll::-webkit-scrollbar{width:3px}
#sb-scroll::-webkit-scrollbar-track{background:transparent}
#sb-scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,.09);border-radius:2px}
#sb-scroll::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.18)}

.f-row{
  display:flex;align-items:center;gap:7px;
  padding:4px 14px;cursor:pointer;
  font-size:11px;color:var(--text);
  transition:background .1s;position:relative;overflow:hidden;
}
.f-row:hover{background:rgba(255,255,255,.04)}
.f-row.active{
  background:rgba(59,158,255,.07);color:var(--blue);
}
.f-row.active::before{
  content:'';position:absolute;left:0;top:0;bottom:0;
  width:2px;background:var(--blue);box-shadow:0 0 10px var(--blue)
}
.f-ico{font-size:9px;flex-shrink:0;opacity:.7}
.f-name{
  font-family:'JetBrains Mono',monospace;font-size:10.5px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1
}
.f-arrow{
  font-size:8px;color:var(--text-lo);flex-shrink:0;
  transition:transform .2s;line-height:1
}
.f-row.open .f-arrow{transform:rotate(90deg)}

.sym-group{overflow:hidden;transition:max-height .25s ease}
.s-row{
  display:flex;align-items:center;gap:7px;
  padding:3px 14px 3px 30px;cursor:pointer;
  font-family:'JetBrains Mono',monospace;font-size:10px;
  color:var(--text);transition:color .1s,background .1s;
}
.s-row:hover{color:var(--text-hi);background:rgba(255,255,255,.03)}
.s-dot{width:5px;height:5px;border-radius:50%;flex-shrink:0}
.s-dot.fn{background:var(--violet)}
.s-dot.cl{background:var(--amber);border-radius:1px;transform:rotate(45deg)}
.s-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* ── graph canvas ── */
#canvas{
  position:fixed;
  left:var(--sidebar);top:var(--top);right:0;bottom:0;
  transition:left .32s cubic-bezier(.4,0,.2,1);
  overflow:hidden;
}
#canvas.full{left:0}

#viz{width:100%;height:100%}

/* ── SVG node/edge styles ── */
.node-g{cursor:pointer}

.n-body{transition:filter .18s,opacity .2s}
.node-g:hover .n-body{filter:brightness(1.5) drop-shadow(0 0 7px currentColor)}
.node-g.sel .n-body{filter:brightness(1.7) drop-shadow(0 0 12px currentColor)}
.node-g.dim .n-body{opacity:.1}

.n-label{
  font-family:'JetBrains Mono',monospace;font-size:9.5px;
  fill:var(--text);pointer-events:none;
  transition:fill .18s,opacity .18s
}
.node-g:hover .n-label{fill:var(--text)}
.node-g.sel  .n-label{fill:var(--text-hi)}
.node-g.dim  .n-label{opacity:.07}

.edge{fill:none;stroke-width:1;transition:opacity .2s,stroke-width .2s}
.edge.calls{
  stroke:rgba(159,122,234,.36);
  stroke-dasharray:5 4;
  animation:flow 2.2s linear infinite
}
.edge.imports{stroke:rgba(59,158,255,.18)}
.edge.defined-in{stroke:rgba(255,255,255,.07);stroke-dasharray:2 3}
.edge.dim{opacity:.04}
.edge.lit{stroke-width:1.8;opacity:1}
.edge.calls.lit{stroke:rgba(159,122,234,.9)}
.edge.imports.lit{stroke:rgba(59,158,255,.9)}
.edge.defined-in.lit{stroke:rgba(255,255,255,.5)}

@keyframes flow{to{stroke-dashoffset:-18}}

/* ── detail panel ── */
#detail{
  position:fixed;right:0;top:var(--top);bottom:0;width:290px;
  background:rgba(5,5,14,0.95);backdrop-filter:blur(24px);
  border-left:1px solid var(--border);
  transform:translateX(100%);
  transition:transform .3s cubic-bezier(.4,0,.2,1);
  z-index:150;display:flex;flex-direction:column;overflow:hidden
}
#detail.open{transform:translateX(0)}

.d-top{
  padding:18px 18px 14px;border-bottom:1px solid var(--border);
  position:relative;flex-shrink:0
}
.d-badge{
  display:inline-block;font-size:8.5px;letter-spacing:.18em;
  text-transform:uppercase;padding:3px 8px;border-radius:3px;
  margin-bottom:8px;font-weight:600
}
.d-badge.file    {background:rgba(59,158,255,.12);color:var(--blue)}
.d-badge.function{background:rgba(159,122,234,.12);color:var(--violet)}
.d-badge.class   {background:rgba(246,194,68,.12); color:var(--amber)}

.d-name{
  font-family:'JetBrains Mono',monospace;font-size:13px;
  color:var(--text-hi);word-break:break-all;line-height:1.5
}
.d-path{
  margin-top:5px;font-family:'JetBrains Mono',monospace;
  font-size:9.5px;color:var(--text-lo);word-break:break-all;line-height:1.5
}
.d-close{
  position:absolute;top:14px;right:14px;
  width:26px;height:26px;border-radius:50%;
  background:var(--glass2);border:1px solid var(--border);
  color:var(--text-lo);cursor:pointer;
  display:flex;align-items:center;justify-content:center;font-size:15px;
  transition:background .15s,color .15s
}
.d-close:hover{background:rgba(255,255,255,.08);color:var(--text)}

.d-body{flex:1;overflow-y:auto;padding:14px 18px}
.d-body::-webkit-scrollbar{width:3px}
.d-body::-webkit-scrollbar-track{background:transparent}
.d-body::-webkit-scrollbar-thumb{background:rgba(255,255,255,.09);border-radius:2px}

.d-sec{margin-bottom:18px}
.d-sec-lbl{
  font-size:8.5px;letter-spacing:.18em;text-transform:uppercase;
  color:var(--text-lo);margin-bottom:7px;font-weight:600
}
.d-list{list-style:none;display:flex;flex-direction:column;gap:3px}
.d-item{
  padding:5px 10px;
  background:var(--glass2);border:1px solid var(--border);
  border-radius:5px;
  font-family:'JetBrains Mono',monospace;font-size:10px;
  color:var(--text);cursor:pointer;word-break:break-all;
  transition:background .1s,border-color .1s
}
.d-item:hover{background:rgba(255,255,255,.06);border-color:var(--border2)}

/* ── legend ── */
#legend{
  position:fixed;bottom:18px;
  left:calc(var(--sidebar) + 18px);
  display:flex;gap:14px;
  background:rgba(5,5,14,.82);backdrop-filter:blur(12px);
  border:1px solid var(--border);border-radius:8px;
  padding:7px 14px;font-size:10px;color:var(--text-lo);
  z-index:100;transition:left .32s cubic-bezier(.4,0,.2,1);
  pointer-events:none;
}
#legend.full{left:18px}
.leg{display:flex;align-items:center;gap:5px}
.leg-f {width:9px;height:9px;border-radius:2px;background:var(--blue); box-shadow:0 0 5px var(--blue)}
.leg-fn{width:8px;height:8px;border-radius:50%;background:var(--violet);box-shadow:0 0 5px var(--violet)}
.leg-cl{
  width:7px;height:7px;background:var(--amber);
  box-shadow:0 0 5px var(--amber);transform:rotate(45deg);border-radius:1px
}
.leg-calls{
  width:18px;height:2px;
  background:linear-gradient(90deg,transparent,rgba(159,122,234,.9),transparent)
}
.leg-imp{
  width:18px;height:1px;
  background:linear-gradient(90deg,transparent,rgba(59,158,255,.8),transparent)
}
.leg-def{
  width:18px;height:1px;
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent)
}

/* ── tooltip ── */
#tip{
  position:fixed;pointer-events:none;z-index:300;
  background:rgba(5,5,14,.96);border:1px solid var(--border2);
  border-radius:7px;padding:8px 12px;
  opacity:0;transform:translateY(5px);
  transition:opacity .15s,transform .15s;max-width:220px
}
#tip.on{opacity:1;transform:translateY(0)}
#tip-name{font-family:'JetBrains Mono',monospace;font-size:11.5px;color:var(--text-hi);margin-bottom:2px}
#tip-meta{font-size:9.5px;color:var(--text-lo)}

/* ── spinner ── */
#loader{
  position:fixed;inset:0;z-index:1000;background:var(--bg);
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;
  transition:opacity .4s
}
#loader.gone{opacity:0;pointer-events:none}
.spin{
  width:36px;height:36px;border:2px solid var(--border);
  border-top-color:var(--blue);border-radius:50%;
  animation:spin .7s linear infinite
}
@keyframes spin{to{transform:rotate(360deg)}}
.load-txt{font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:var(--text-lo)}
</style>
</head>
<body>

<div id="nebula"></div>
<div id="grid"></div>

<!-- Loader -->
<div id="loader">
  <div class="spin"></div>
  <div class="load-txt">Building graph&hellip;</div>
</div>

<!-- Topbar -->
<div id="topbar">
  <div class="logo">
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
      <circle cx="11" cy="4.5" r="2.5" fill="#3b9eff"/>
      <circle cx="4"  cy="17"  r="2.5" fill="#9f7aea"/>
      <circle cx="18" cy="17"  r="2.5" fill="#f6c244"/>
      <line x1="11" y1="7" x2="5.2"  y2="14.5" stroke="rgba(159,122,234,.7)" stroke-width="1.4"/>
      <line x1="11" y1="7" x2="16.8" y2="14.5" stroke="rgba(159,122,234,.7)" stroke-width="1.4"/>
      <line x1="6.5" y1="17" x2="15.5" y2="17" stroke="rgba(59,158,255,.45)" stroke-width="1.4"/>
    </svg>
    CGX
  </div>

  <div class="sep"></div>

  <div class="stat">
    <div class="dot f"></div>
    <span id="s-files" class="stat-val">${filesCount}</span>
    <span>files</span>
  </div>
  <div class="stat">
    <div class="dot s"></div>
    <span id="s-syms" class="stat-val">${symbolsCount}</span>
    <span>symbols</span>
  </div>
  <div class="stat">
    <div class="dot e"></div>
    <span id="s-edges" class="stat-val">—</span>
    <span>edges</span>
  </div>

  <div class="search-wrap">
    <svg class="search-ico" width="13" height="13" viewBox="0 0 24 24" fill="none"
         stroke="currentColor" stroke-width="2.2">
      <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
    </svg>
    <input id="search" type="text" placeholder="Search symbols…" autocomplete="off" spellcheck="false">
  </div>

  <button class="icon-btn" id="sb-toggle" title="Toggle sidebar">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <line x1="9" y1="3" x2="9" y2="21"/>
    </svg>
  </button>
</div>

<!-- Sidebar -->
<div id="sidebar">
  <div class="sb-head">
    <span>Explorer</span>
    <span class="sb-count" id="sb-count">— files</span>
  </div>
  <div id="sb-scroll">
    <div id="sb-list"></div>
  </div>
</div>

<!-- Graph -->
<div id="canvas">
  <svg id="viz"></svg>
</div>

<!-- Detail panel -->
<div id="detail">
  <div class="d-top">
    <div class="d-badge" id="d-badge">—</div>
    <div class="d-name" id="d-name">—</div>
    <div class="d-path" id="d-path"></div>
    <button class="d-close" id="d-close">×</button>
  </div>
  <div class="d-body" id="d-body"></div>
</div>

<!-- Legend -->
<div id="legend">
  <div class="leg"><div class="leg-f"></div>File</div>
  <div class="leg"><div class="leg-fn"></div>Function</div>
  <div class="leg"><div class="leg-cl"></div>Class</div>
  <div class="leg"><div class="leg-calls"></div>Calls</div>
  <div class="leg"><div class="leg-imp"></div>Imports</div>
  <div class="leg"><div class="leg-def"></div>Defined in</div>
</div>

<!-- Tooltip -->
<div id="tip"><div id="tip-name"></div><div id="tip-meta"></div></div>

<script src="https://d3js.org/d3.v7.min.js"></script>
<script>
// ── Data ─────────────────────────────────────────────────────────────────────
let G = ${graphDataStr};

// ── State ─────────────────────────────────────────────────────────────────────
let selNode = null, query = '', sbOpen = true;
let sim, linkSel, nodeSel, gRoot;

// ── Helpers ───────────────────────────────────────────────────────────────────
const C = { file:'#3b9eff', function:'#9f7aea', class:'#f6c244', symbol:'#6b7280' };

function col(d){ return C[d.type] || C.symbol }
function R(d){ return d.type==='file' ? 10 : d.type==='class' ? 8 : 6 }

function sn(id){
  if(id.includes('::')){
    const p = id.split('::'); return p[p.length-1];
  }
  const p = id.split('/'); return p[p.length-1] || id;
}

// ── SVG Setup ─────────────────────────────────────────────────────────────────
const area   = document.getElementById('canvas');
let W = area.clientWidth, H = area.clientHeight;

const svg = d3.select('#viz');
let g;

const zoom = d3.zoom()
  .scaleExtent([0.08, 5])
  .on('zoom', e => g.attr('transform', e.transform));

svg.call(zoom);

// Defs: arrowhead
const defs = svg.append('defs');
defs.append('marker')
  .attr('id','arr').attr('viewBox','-0 -4 8 8')
  .attr('refX',15).attr('refY',0)
  .attr('orient','auto').attr('markerWidth',5).attr('markerHeight',5)
  .append('path').attr('d','M0,-4L8,0L0,4')
  .attr('fill','rgba(159,122,234,0.45)');

g = svg.append('g');

// ── Build ─────────────────────────────────────────────────────────────────────
function build(){
  g.selectAll('*').remove();
  document.getElementById('s-edges').textContent = G.links.length;

  sim = d3.forceSimulation(G.nodes)
    .force('link', d3.forceLink(G.links).id(d=>d.id)
      .distance(d => d.type==='IMPORTS'?110:72).strength(.45))
    .force('charge', d3.forceManyBody().strength(d => d.type==='file'?-260:-110))
    .force('center',  d3.forceCenter(W/2, H/2))
    .force('collide', d3.forceCollide().radius(d=>R(d)+7).iterations(2))
    .alphaDecay(.016);

  // Edges
  linkSel = g.append('g').selectAll('line')
    .data(G.links).join('line')
    .attr('class', d => 'edge '+(d.type==='CALLS'?'calls':d.type==='IMPORTS'?'imports':'defined-in'))
    .attr('marker-end', d => d.type==='CALLS'?'url(#arr)':null);

  // Nodes
  const ng = g.append('g').selectAll('.node-g')
    .data(G.nodes).join('g')
    .attr('class','node-g')
    .call(d3.drag()
      .on('start', (e,d)=>{ if(!e.active) sim.alphaTarget(.15).restart(); d.fx=d.x; d.fy=d.y })
      .on('drag',  (e,d)=>{ d.fx=e.x; d.fy=e.y })
      .on('end',   (e,d)=>{ if(!e.active) sim.alphaTarget(0); d.fx=null; d.fy=null }))
    .on('click',     nodeClick)
    .on('mouseover', nodeOver)
    .on('mouseout',  nodeOut);

  nodeSel = ng;

  ng.each(function(d){
    const el = d3.select(this), r = R(d), c = col(d);
    if(d.type==='file'){
      el.append('rect').attr('class','n-body')
        .attr('width',r*2.2).attr('height',r*2.2)
        .attr('x',-r*1.1).attr('y',-r*1.1)
        .attr('rx',3).attr('fill',c).attr('fill-opacity',.88)
        .style('color',c);
    } else if(d.type==='class'){
      el.append('polygon').attr('class','n-body')
        .attr('points',\`0,\${-r*1.35} \${r*1.35},0 0,\${r*1.35} \${-r*1.35},0\`)
        .attr('fill',c).attr('fill-opacity',.88)
        .style('color',c);
    } else {
      el.append('circle').attr('class','n-body')
        .attr('r',r).attr('fill',c).attr('fill-opacity',.82)
        .style('color',c);
    }
    el.append('text').attr('class','n-label')
      .attr('dy', r+11).attr('text-anchor','middle')
      .text(sn(d.id));
  });

  sim.on('tick', () => {
    linkSel
      .attr('x1',d=>d.source.x).attr('y1',d=>d.source.y)
      .attr('x2',d=>d.target.x).attr('y2',d=>d.target.y);
    nodeSel.attr('transform',d=>\`translate(\${d.x},\${d.y})\`);
  });
}

// ── Interactions ──────────────────────────────────────────────────────────────
const tip = document.getElementById('tip');

function nodeOver(e,d){
  document.getElementById('tip-name').textContent = sn(d.id);
  document.getElementById('tip-meta').textContent =
    d.type + (d.file && d.type!=='file' ? '  ·  '+sn(d.file) : '');
  tip.classList.add('on');
  moveTip(e);
}
function nodeOut(){ tip.classList.remove('on') }
svg.on('mousemove', e => { if(tip.classList.contains('on')) moveTip(e) });
function moveTip(e){
  tip.style.left = (e.clientX+15)+'px';
  tip.style.top  = (e.clientY-8)+'px';
}

function nodeClick(e, d){
  e.stopPropagation();
  if(selNode && selNode.id===d.id){ selNode=null; closeDetail(); resetHL(); return }
  selNode = d;
  highlight(d);
  showDetail(d);
  hlSbFile(d.type==='file' ? d.id : d.file);
}

svg.on('click', ()=>{ selNode=null; closeDetail(); resetHL() });

function highlight(d){
  const nb = new Set([d.id]);
  G.links.forEach(l=>{
    const s=l.source.id||l.source, t=l.target.id||l.target;
    if(s===d.id) nb.add(t);
    if(t===d.id) nb.add(s);
  });
  nodeSel.classed('sel', n=>n.id===d.id).classed('dim', n=>!nb.has(n.id));
  linkSel
    .classed('dim', l=>{ const s=l.source.id||l.source,t=l.target.id||l.target; return s!==d.id&&t!==d.id })
    .classed('lit', l=>{ const s=l.source.id||l.source,t=l.target.id||l.target; return s===d.id||t===d.id });
}

function resetHL(){
  if(nodeSel) nodeSel.classed('sel dim',false);
  if(linkSel) linkSel.classed('dim lit',false);
}

function centerOn(d){
  const t = d3.zoomTransform(svg.node());
  svg.transition().duration(380)
    .call(zoom.transform,
      d3.zoomIdentity.translate(W/2 - t.k*d.x, H/2 - t.k*d.y).scale(t.k));
}

// ── Detail panel ──────────────────────────────────────────────────────────────
function showDetail(d){
  const badge = document.getElementById('d-badge');
  badge.textContent = d.type;
  badge.className = 'd-badge '+(C[d.type]?d.type:'');

  document.getElementById('d-name').textContent = sn(d.id);
  document.getElementById('d-path').textContent =
    d.type!=='file' && d.file ? d.file : d.id;

  const body = document.getElementById('d-body');
  body.innerHTML = '';

  const out=[], inp=[], imp=[];
  G.links.forEach(l=>{
    const s=l.source.id||l.source, t=l.target.id||l.target;
    if(l.type==='CALLS'   && s===d.id) out.push(t);
    if(l.type==='CALLS'   && t===d.id) inp.push(s);
    if(l.type==='IMPORTS' && s===d.id) imp.push(t);
  });

  function sec(lbl, items){
    if(!items.length) return;
    const div = document.createElement('div'); div.className='d-sec';
    const h = document.createElement('div'); h.className='d-sec-lbl';
    h.textContent = lbl+' ('+items.length+')';
    const ul = document.createElement('ul'); ul.className='d-list';
    items.forEach(id=>{
      const li = document.createElement('li'); li.className='d-item';
      li.textContent = sn(id); li.title = id;
      li.onclick = ()=>{
        const tn = G.nodes.find(n=>n.id===id);
        if(tn){ nodeClick({stopPropagation:()=>{}}, tn); centerOn(tn) }
      };
      ul.appendChild(li);
    });
    div.appendChild(h); div.appendChild(ul); body.appendChild(div);
  }

  sec('Calls', out); sec('Called by', inp); sec('Imports', imp);

  if(!out.length && !inp.length && !imp.length)
    body.innerHTML='<div style="color:var(--text-lo);font-size:11px;padding-top:4px;">No connections in graph.</div>';

  document.getElementById('detail').classList.add('open');
}

function closeDetail(){ document.getElementById('detail').classList.remove('open') }
document.getElementById('d-close').onclick = ()=>{ selNode=null; closeDetail(); resetHL() };

// ── Search ───────────────────────────────────────────────────────────────────
document.getElementById('search').addEventListener('input', function(){
  query = this.value.trim().toLowerCase();
  if(!query){ resetHL(); renderSb(''); return }
  const hits = new Set();
  G.nodes.forEach(n=>{
    if(sn(n.id).toLowerCase().includes(query)||n.id.toLowerCase().includes(query))
      hits.add(n.id);
  });
  if(nodeSel) nodeSel.classed('sel',n=>hits.has(n.id)).classed('dim',n=>!hits.has(n.id));
  if(linkSel) linkSel.classed('dim',true).classed('lit',false);
  renderSb(query);
});

// ── Sidebar ───────────────────────────────────────────────────────────────────
function renderSb(filter){
  const list = document.getElementById('sb-list');
  list.innerHTML = '';
  const files = G.nodes.filter(n=>n.type==='file');
  document.getElementById('sb-count').textContent = files.length+' files';

  files.forEach(f=>{
    const fn = sn(f.id).toLowerCase();
    const syms = G.nodes.filter(n=>n.file===f.id && n.type!=='file');
    const mSyms = filter ? syms.filter(s=>sn(s.id).toLowerCase().includes(filter)) : syms;
    if(filter && !fn.includes(filter) && !mSyms.length) return;

    const row = document.createElement('div');
    row.className='f-row';
    row.dataset.id = f.id;
    row.innerHTML =
      \`<span class="f-ico" style="color:var(--blue)">▪</span>\`+
      \`<span class="f-name">\${sn(f.id)}</span>\`+
      (syms.length ? \`<span class="f-arrow">›</span>\` : '');
    row.onclick = ()=>{ nodeClick({stopPropagation:()=>{}},f); centerOn(f) };

    const grp = document.createElement('div');
    grp.className='sym-group';
    grp.style.maxHeight='0';

    if(syms.length){
      const arrow = row.querySelector('.f-arrow');
      arrow.onclick = e=>{
        e.stopPropagation();
        const open = row.classList.toggle('open');
        grp.style.maxHeight = open ? grp.scrollHeight+40+'px' : '0';
      };
      (filter ? mSyms : syms).forEach(s=>{
        const sr = document.createElement('div'); sr.className='s-row';
        const dotCls = s.type==='class' ? 'cl' : 'fn';
        sr.innerHTML=\`<span class="s-dot \${dotCls}"></span><span class="s-name">\${sn(s.id)}</span>\`;
        sr.onclick = e=>{
          e.stopPropagation();
          nodeClick({stopPropagation:()=>{}},s); centerOn(s);
        };
        grp.appendChild(sr);
      });
      if(filter && mSyms.length){
        row.classList.add('open');
        grp.style.maxHeight = '999px';
      }
    }

    list.appendChild(row);
    if(syms.length) list.appendChild(grp);
  });
}

function hlSbFile(fileId){
  document.querySelectorAll('.f-row').forEach(el=>{
    el.classList.toggle('active', el.dataset.id===fileId);
  });
}

// ── Sidebar toggle ───────────────────────────────────────────────────────────
document.getElementById('sb-toggle').onclick = ()=>{
  sbOpen = !sbOpen;
  document.getElementById('sidebar').classList.toggle('closed', !sbOpen);
  document.getElementById('canvas').classList.toggle('full', !sbOpen);
  document.getElementById('legend').classList.toggle('full', !sbOpen);
  setTimeout(()=>{
    W = area.clientWidth;
    sim.force('center', d3.forceCenter(W/2, H/2)).alpha(.08).restart();
  }, 340);
};

// ── Resize ───────────────────────────────────────────────────────────────────
window.addEventListener('resize', ()=>{
  W = area.clientWidth; H = area.clientHeight;
  sim.force('center', d3.forceCenter(W/2, H/2));
});

// ── WebSocket live updates ────────────────────────────────────────────────────
function ws(){
  try{
    const sock = new WebSocket('ws://localhost:6789');
    sock.onmessage = e => {
      const m = JSON.parse(e.data);
      if(m.type !== 'delta') return;
      let dirty=false;
      (m.delta.symbols?.added||[]).forEach(s=>{
        const id = m.file+'::'+s.name;
        if(!G.nodes.find(n=>n.id===id)){
          G.nodes.push({id,type:s.type||'symbol',file:m.file});
          G.links.push({source:m.file,target:id,type:'DEFINED_IN'});
          dirty=true;
        }
      });
      (m.delta.symbols?.removed||[]).forEach(s=>{
        const id = m.file+'::'+s.name;
        G.nodes = G.nodes.filter(n=>n.id!==id);
        G.links = G.links.filter(l=>(l.source.id||l.source)!==id&&(l.target.id||l.target)!==id);
        dirty=true;
      });
      if(dirty){
        build(); renderSb(query);
        document.getElementById('s-syms').textContent =
          G.nodes.filter(n=>n.type!=='file').length;
      }
    };
    sock.onclose = ()=>setTimeout(ws, 3000);
  }catch(e){}
}

// ── Init ─────────────────────────────────────────────────────────────────────
setTimeout(()=>{
  build();
  renderSb('');

  // Fade in once simulation has settled a bit
  setTimeout(()=>{
    const ld = document.getElementById('loader');
    ld.classList.add('gone');
    setTimeout(()=>ld.remove(), 420);
  }, 700);
}, 30);

ws();
</script>
</body>
</html>`;
}

module.exports = { getHtml };
