// Mask TeX before Markdown so |, *, numeric brackets, and multiline displays
// stay inside their formula. Code always takes precedence. The dollar form
// requires a non-space opener and cannot open/close in a numeric price range.
const spans = /(?:^ {0,3}`{3}[^\n]*\n[\s\S]*?(?:^ {0,3}`{3}[ \t]*$|(?![\s\S]))|`[^`\n]+`|\\[\\$]|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\$\$(?:\\.|[^$\\]|\$(?!\$))+?\$\$|(?<![\d$])\$(?![\s$])(?:\\.|[^$\\\n`])+?(?<!\s)\$(?![\d$]))/gm;
// During streaming, show only complete equations. Never hide a price or
// suppress the tail of a final/aborted reply if its syntax is incomplete.
const opener=/\\[[(]|\$\$|(?<![\d$])\$(?=[A-Za-z\\{])/;
export function outsideNotation(text, transform, partial=false) {
  let cursor=0, result='';
  for (const m of text.matchAll(spans)) {
    const part=text.slice(cursor,m.index);
    if (partial && opener.test(part)) return result+transform(part.slice(0,part.search(opener)));
    result+=transform(part)+m[0];
    cursor=m.index+m[0].length;
  }
  const tail=text.slice(cursor);
  if(partial && opener.test(tail)) {
    loader??=load();
    return result+transform(tail.slice(0,tail.search(opener)));
  }
  return result+transform(tail);
}

export function maskMath(text) {
  const formulas=[];
  if (!/[\\$]/.test(text)) return {text, formulas};
  text=text.replace(/[\ue000\ue001]/g,'\ufffd').replace(spans,raw=>{
    if(raw.trimStart().startsWith('`') || raw.length<=2 || formulas.length>=96) return raw;
    const display=raw.startsWith('$$')||raw.startsWith('\\[');
    const width=raw[0]==='$'&&!display ? 1 : 2;
    const tex=raw.slice(width,-width).trim();
    if (!tex || tex.length>2048) return raw;
    const id=formulas.push({raw,display})-1;
    return '\ue000'+id+'\ue001';
  });
  return {text, formulas};
}

let loader, render;
function load() {
  // Both assets and all fonts are served from the site. No network typesetting.
  const css=document.createElement('link');
  css.rel='stylesheet';
  css.href=new URL('../math/katex-0.19.1/katex.css',import.meta.url).href;
  const styles=new Promise((resolve,reject)=>{
    css.onload=resolve;
    css.onerror=reject;
    document.head.append(css);
  });
  return Promise.all([import('../math/katex-0.19.1/katex.js'),styles])
    .then(([lib])=>{ render=lib.render; })
    .catch(()=>{ css.remove(); loader=null; }); // Leave readable, copyable TeX.
}

// Cache only within the answer, so a streamed response never re-parses its
// earlier formulas and a discarded conversation can be garbage-collected.
const caches=new WeakMap();
function typeset(node,cache) {
  const raw=node.dataset.tex;
  // Stacked digits in a short table formula otherwise shrink to script
  // size on mobile. Keep the author's delimiters and the copy text intact.
  const stacked=raw.length<120 && node.closest('td, th') && /\\(?:frac|binom)\b/.test(raw);
  const key=stacked?'cell:'+raw:raw;
  const cached=cache.get(key);
  if(cached) { node.replaceChildren(cached.cloneNode(true)); return; }
  if(cache.has(key))return;
  const displayMode=node.classList.contains('math-display');
  // The enlarged reader reuses inline source in display mode.
  const width=raw[0]==='$'&&!raw.startsWith('$$') ? 1 : 2;
  const tex=raw.slice(width,-width).trim();
  cache.set(key,null);
  if(/\\(?:[egx]?def|let|futurelet|(?:re)?newcommand|providecommand|includegraphics|href|url|html\w*|class|style|cssId|color\w*|textcolor|raisebox|rule|unicode)\b/i.test(tex))return;
  try {
    render(stacked?'\\displaystyle '+tex:tex,node,{displayMode,trust:false,throwOnError:true,strict:'ignore',
      maxExpand:300,maxSize:8,macros:{}});
    cache.set(key,node.firstElementChild.cloneNode(true));
  } catch { node.textContent=raw; }
}

export function prepareMath(target,fragment) {
  const nodes=fragment.querySelectorAll('.research-math');
  if (!nodes.length) return;
  let cache=caches.get(target);
  if(!cache) { cache=new Map(); caches.set(target,cache); }
  if(render) {
    for(const node of nodes) typeset(node,cache);
    return;
  }
  if(cache.pending)return;
  cache.pending=true;
  (loader??=load()).then(()=>{
    cache.pending=false;
    if(render) for(const node of target.querySelectorAll('.research-math')) typeset(node,cache);
  });
}
