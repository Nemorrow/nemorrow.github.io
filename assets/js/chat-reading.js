import {prepareMath} from './chat-math.js?v=3';

// Enhance completed answers after their copy text has been captured.
// Never interpret generated text as markup, link targets or CSS classes.
function part(tag,cls,text) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  if (text) node.textContent=text;
  return node;
}
function control(name,label,action) {
  const button=part('button','reading-control reading-'+name);
  button.type='button';
  button.title=label;
  button.setAttribute('aria-label',label);
  button.addEventListener('click',action);
  return button;
}
function copyButton(source,target,t,formula=false) {
  const label=formula?t('Copy LaTeX','复制 LaTeX'):t('Copy code','复制代码');
  const status=part('span');
  status.setAttribute('role','status');
  let timer;
  const button=control('copy',label,async()=>{
    try {
      await navigator.clipboard.writeText(source);
      status.textContent=t('Copied','已复制');
      button.dataset.copied='';
    } catch {
      // On a restricted clipboard select the source, never duplicate
      // HTML and MathML representations of a rendered formula.
      if (formula) target.hidden=false;
      window.getSelection()?.selectAllChildren(target);
      status.textContent=t('Selected','已选中');
    }
    clearTimeout(timer);
    timer=setTimeout(()=>{
      delete button.dataset.copied;
      status.textContent='';
    },1800);
  });
  button.append(status);
  return button;
}

// One lexical pass. Keep indentation, trailing spaces and all other text.
const names=new Map(Object.entries({
  py:'Python',python:'Python',js:'JavaScript',javascript:'JavaScript',jsx:'JSX',
  ts:'TypeScript',typescript:'TypeScript',tsx:'TSX',json:'JSON',sql:'SQL',
  bash:'Bash',shell:'Shell',sh:'Shell',zsh:'Zsh',yaml:'YAML',yml:'YAML',r:'R',
  c:'C',cpp:'C++','c++':'C++',java:'Java',go:'Go',rs:'Rust',rust:'Rust',
  swift:'Swift',css:'CSS',html:'HTML',xml:'XML',tex:'TeX',latex:'LaTeX',md:'Markdown'
}));
const keywords=new Set(('def class if else elif for in as not is return while lambda from import yield try except raise finally '+
  'and or with pass async await break continue const function let var new export default switch case extends throw catch '+
  'of typeof do struct public private static void int double bool float char enum fn mut func package type interface '+
  'match use select distinct where join left right on by having group order asc desc limit union when then end into '+
  'insert values create table update set delete null true false none').split(' '));
function highlight(code,lang) {
  const text=code.textContent;
  if (!names.has(lang)||text.length>24000||/^(?:md|tex|latex|html|xml)$/.test(lang))return;
  const comment=lang==='sql'?/--[^\n]*/:/^(?:python|py|bash|sh|shell|zsh|r|ya?ml)$/.test(lang)?/#[^\n]*/:/\/\/[^\n]*/;
  const tokens=new RegExp('('+comment.source+')|'+/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\\n])*\x60)|\b(0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b|[a-z_]\w*/.source,'gi');
  const result=document.createDocumentFragment();
  let start=0;
  for (const match of text.matchAll(tokens)) {
    const kind=match[1]?'comment':match[2]?'literal':match[3]?'number':
      keywords.has(match[0].toLowerCase())?'keyword':null;
    if (!kind) continue;
    result.append(text.slice(start,match.index),part('span','reading-'+kind,match[0]));
    start=match.index+match[0].length;
  }
  result.append(text.slice(start));
  code.replaceChildren(result);
}
function presentCode(pre,t) {
  const code=pre.querySelector('code');
  if(!code)return;
  const language=(pre.dataset.language||'').toLowerCase();
  const label=names.get(language)||t('Code','代码');
  const header=part('div','reading-bar');
  header.append(part('span','',label),copyButton(code.textContent,code,t));
  const group=part('div','reading-code');
  pre.replaceWith(group);
  group.append(header,pre);
  pre.tabIndex=0;
  highlight(code,language);
}

// Full names and destinations come from the publication list on this page.
// Short names are ambiguous: require a matching record from this exact turn.
const shorts=new Map(Object.entries({
  lei2026stabilizing:'MinPRO',song2026eapo:'EAPO',lei2025revisiting:'IBRO',
  lei2026offline:'SDR',lei2025image:'CiP',lei2025state:'SDW',pan2025earthsynth:'EarthSynth',
  lei2024offline:'OBD',lei2024a:'Dataset distillation survey',lei2025attentive:'Attentive Learning',
  lei2025understanding:'Decision Boundary Variability',chen2023spectral:'Spectral Complexity',
  lei2021spatialtemporalfusion:'STF-BNN',he2021neural:'Neural Hash Encoders'
}));
function linkPapers(answer,t,focus) {
  const labels=new Map();
  for(const row of document.querySelectorAll('#publication-groups .publication-item[id^="paper-"]')){
    const link=row.querySelector('.publication-links a.paper-link[href]');
    const title=row.querySelector('.publication-title')?.textContent.trim();
    if(!title||!link||!(link.protocol==='https:' || (link.protocol==='http:' && link.origin===location.origin)))continue;
    const id=row.id.slice(6);
    const paper={title,url:link.href};
    labels.set(title,paper);
    if (focus.includes(id) && shorts.has(id))labels.set(shorts.get(id),paper);
  }
  if(!labels.size)return;
  const keys=[...labels.keys()].sort((a,b)=>b.length-a.length)
    .map(name=>name.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&'));
  const match=new RegExp('(?<![\\w./@#-])(?:'+keys.join('|')+')(?![\\w/@#-]|\\.\\w)','g');
  const walk=document.createTreeWalker(answer,NodeFilter.SHOW_TEXT,{
    acceptNode:n=>n.parentElement.closest('pre,code,a,.research-math,button') ?
      NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT
  });
  const found=new Set(), nodes=[];
  while (walk.nextNode())nodes.push(walk.currentNode);
  for(const node of nodes) {
    const text=node.data;
    const next=document.createDocumentFragment();
    let start=0;
    for(const m of text.matchAll(match)) {
      const paper=labels.get(m[0]);
      if(found.has(paper))continue;
      found.add(paper);
      const a=part('a','reading-paper',m[0]);
      a.href=paper.url;
      a.target='_blank';
      a.rel='noopener noreferrer';
      a.title=paper.title+' · PDF';
      a.setAttribute('aria-label',m[0]+t(' · Open PDF in a new tab',' · 在新标签页打开 PDF'));
      next.append(text.slice(start,m.index),a);
      start=m.index+m[0].length;
    }
    if(start) { next.append(text.slice(start)); node.replaceWith(next); }
  }
}

// Native dialogs retain the reading position and trap focus. A formula in
// a table can open above that table, then return to the same cell.
function openReader(source,t) {
  const desk=source.closest('.research-desk');
  if (!desk) return;
  const math=source.matches('.research-math');
  const title=math?t('Formula','公式'):t('Table','表格');
  const dialog=part('dialog','reading-view');
  dialog.setAttribute('aria-label',title);
  dialog.lang=source.closest('[lang]')?.lang||'en';
  const bar=part('div','reading-bar');
  const content=part('div','reading-body');
  const nested=!!source.closest('.reading-view');
  const close=control(nested?'back':'close',nested?t('Back to table','返回表格'):t('Close','关闭'),()=>dialog.close());
  const heading=part('span','',title);
  heading.tabIndex=-1;
  heading.autofocus=true;
  bar.append(heading);
  if (math) {
    const copy=part('span','research-math math-display',source.dataset.tex);
    copy.dataset.tex=source.dataset.tex;
    copy.tabIndex=0;
    const latex=part('pre','reading-tex',source.dataset.tex);
    latex.hidden=true;
    bar.append(copyButton(source.dataset.tex,latex,t,true));
    content.append(copy,latex);
  } else {
    const grid=source.cloneNode(true);
    grid.querySelectorAll('.research-math').forEach(node=>wireFormula(node,t));
    content.append(grid);
  }
  prepareMath(content,content);
  bar.append(close);
  dialog.append(bar,content);
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  });
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  desk.append(dialog);
  dialog.showModal();
}
function wireFormula(math,t) {
  const label=t('Enlarge formula','放大公式');
  math.tabIndex=0;
  math.setAttribute('role','button');
  math.setAttribute('aria-haspopup','dialog');
  math.setAttribute('aria-label',label+' · '+math.dataset.tex);
  math.title=label;
  math.addEventListener('keydown',e=>{
    if (e.key!=='Enter' && e.key!==' ') return;
    e.preventDefault();
    if (!e.repeat) openReader(math,t);
  });
  math.addEventListener('click',()=>{
    if(window.getSelection()?.type!=='Range')openReader(math,t);
  });
}
function wireTable(table,t) {
  const group=part('div','reading-grid');
  table.replaceWith(group);
  const expand=control('expand',t('Expand table','展开表格'),()=>openReader(table,t));
  expand.setAttribute('aria-haspopup','dialog');
  expand.append(t('Expand','展开'));
  group.append(table,expand);
  const update=()=>{
    if (!table.clientWidth)return;
    const wide=table.scrollWidth>table.clientWidth+1;
    expand.hidden=!wide;
    table.tabIndex=wide?0:-1;
  };
  expand.hidden=true;
  update();
  const observer=new ResizeObserver(update);
  observer.observe(table);
  observer.observe(table.querySelector('table'));
}

export function enhanceReading(target,localize,paperFocus) {
  linkPapers(target,localize,Array.isArray(paperFocus)?paperFocus:[]);
  for(const pre of target.querySelectorAll('pre'))presentCode(pre,localize);
  if(!window.HTMLDialogElement?.prototype.showModal)return;
  for(const math of target.querySelectorAll('.research-math'))wireFormula(math,localize);
  for(const table of target.querySelectorAll('.research-table'))wireTable(table,localize);
}
