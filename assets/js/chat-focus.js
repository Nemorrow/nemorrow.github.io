// Keep the live thread in its original DOM. Only the fold becomes fixed, so
// changing modes preserves selections, drafts, scroll containers and requests.
export function setupFocus({desk,scroll,resize,checkLatest}) {
  const toggle=desk.querySelector('#research-focus');
  const close=desk.querySelector('#research-close');
  const sheet=desk.querySelector('.research-sheet');
  const thread=desk.querySelector('#research-thread');
  const note=desk.querySelector('#research-note');
  const viewport=window.visualViewport;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let saved=null,frame=0,motion;

  function labels(){
    const zh=desk.lang.startsWith('zh');
    toggle.setAttribute('aria-expanded',String(!!saved));
    toggle.setAttribute('aria-label',saved ? (zh?'退出专注模式 (Esc)':'Exit focus mode (Esc)') :
      (zh?'专注阅读':'Focus mode'));
    close.setAttribute('aria-label',saved ? (zh?'收起对话':'Collapse chat') :
      (zh?'收起对话（Esc）':'Collapse chat (Esc)'));
  }

  // The keyboard can shrink and pan the visual viewport in separate events.
  // Never scroll the underlying page to reach a field within the fixed reader.
  function fit(){
    frame=0;
    if(!saved || !viewport || viewport.scale!==1 || viewport.height<=0)return;
    const atEnd=scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop<=8;
    desk.style.setProperty('--focus-top',viewport.offsetTop+'px');
    desk.style.setProperty('--visible-height',viewport.height+'px');
    desk.toggleAttribute('data-short-reader',viewport.height<380);
    if(atEnd)scroll.scrollTop=scroll.scrollHeight;
    const field=document.activeElement;
    if(!note.hidden && field?.matches('input,textarea') && note.contains(field)){
      const box=field.getBoundingClientRect(), bounds=note.getBoundingClientRect();
      if(box.bottom>bounds.bottom-10)note.scrollTop+=box.bottom-bounds.bottom+10;
      else if(box.top<bounds.top+10)note.scrollTop+=box.top-bounds.top-10;
    }
  }
  function queueFit(){
    if(saved && !frame)frame=requestAnimationFrame(fit);
  }

  // Prefer the line being read over a percentage of the entire chat. A
  // narrower column may rewrap a paragraph but its neighbours stay put.
  function location(){
    const top=scroll.getBoundingClientRect().top;
    const row=[...thread.querySelectorAll('.research-question,.research-answer > *')]
      .find(el=>el.getBoundingClientRect().bottom>top);
    const box=row?.getBoundingClientRect();
    return {row,offset:box?top-box.top:0,top:scroll.scrollTop,
      end:scroll.scrollTop>0 && scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop<=8};
  }
  function moveTo(position){
    if(position.end)scroll.scrollTop=scroll.scrollHeight;
    else if(position.row?.isConnected)
      scroll.scrollTop+=position.row.getBoundingClientRect().top-scroll.getBoundingClientRect().top+position.offset;
    else scroll.scrollTop=position.top;
    checkLatest();
  }

  function settle(){
    motion?.cancel();
    if(!reduced.matches)motion=sheet.animate?.([
      {opacity:.93,transform:'translateY(4px)'},{opacity:1,transform:'none'}
    ],{duration:190,easing:'cubic-bezier(.2,.75,.25,1)'});
  }
  function enter(){
    const siblings=[...document.body.children].filter(el=>el instanceof HTMLElement &&
      !el.contains(desk) && !el.inert && !el.matches('dialog,script,style,link'));
    saved={x:window.scrollX,y:window.scrollY,siblings,position:location(),last:thread.lastElementChild};
    desk.style.setProperty('--inline-height',desk.getBoundingClientRect().height+'px');
    desk.setAttribute('role','dialog');
    desk.setAttribute('aria-modal','true');
    desk.setAttribute('data-focus-mode','');
    for(const el of siblings)el.inert=true;
    labels();
    toggle.focus({preventScroll:true});
    fit();
    resize();
    moveTo(saved.position);
    saved.start=scroll.scrollTop;
    settle();
  }
  function exit({restoreFocus=true}={}){
    if(!saved)return;
    const {x,y,siblings,position,last,start}=saved;
    const unchanged=last===thread.lastElementChild && Math.abs(scroll.scrollTop-start)<1;
    const current=unchanged || !note.hidden ? position : location();
    saved=null;
    cancelAnimationFrame(frame);
    frame=0;
    for(const el of siblings)el.inert=false;
    for(const attr of ['role','aria-modal','data-focus-mode','data-short-reader'])desk.removeAttribute(attr);
    for(const key of ['--inline-height','--focus-top','--visible-height','--keyboard-pan'])desk.style.removeProperty(key);
    labels();
    resize();
    moveTo(current);
    if(restoreFocus){
      (toggle.getClientRects().length?toggle:close).focus({preventScroll:true});
      settle();
    }else motion?.cancel();
    window.scrollTo({left:x,top:y,behavior:'instant'});
  }

  toggle.hidden=false;
  labels();
  new MutationObserver(labels).observe(desk,{attributes:true,attributeFilter:['lang']});
  // Safari can expose a keyboard tooltip after a tap when focus is restored
  // programmatically. Preserve its keyboard target without covering the text.
  toggle.addEventListener('click',event=>{
    toggle.toggleAttribute('data-tapped',event.detail>0);
    if(saved)exit();
    else enter();
  });
  toggle.addEventListener('blur',()=>toggle.removeAttribute('data-tapped'));
  toggle.addEventListener('keydown',()=>toggle.removeAttribute('data-tapped'));
  viewport?.addEventListener('resize',queueFit);
  viewport?.addEventListener('scroll',queueFit);
  desk.addEventListener('focusin',queueFit);
  desk.addEventListener('keydown',event=>{
    if(!saved || event.key!=='Tab' || event.defaultPrevented || document.querySelector('dialog[open]'))return;
    const items=[...desk.querySelectorAll('a[href],button,textarea,input,[tabindex]')]
      .filter(el=>el.tabIndex>=0 && !el.matches(':disabled') && el.getClientRects().length);
    const first=items[0],last=items.at(-1);
    if(event.shiftKey?event.target===first:event.target===last){
      event.preventDefault();
      (event.shiftKey?last:first)?.focus({preventScroll:true});
    }
  });
  return {get active(){return !!saved;},exit};
}
