// One explicit next message. Cancelling, stopping, closing or failing the
// previous reply always returns the unsent text to the editor.
export const questionLimit=600;
export function composer({input,form,send,t,isMessage,refresh,showNote,ask,busy,stop}) {
  const byId=name=>document.getElementById('research-'+name);
  const bar=byId('compose-status'), label=byId('compose-label');
  const count=byId('count'), queue=byId('queue'), cancel=byId('cancel');
  const limit=questionLimit;
  let editing=null, queued=null, saved='', composing=false;
  function setText(text,focus=true){
    input.value=text;
    if(focus) {
      input.focus({preventScroll:true});
      input.setSelectionRange(text.length,text.length);
    }
    refresh();
  }
  function restoreEdit(focus=false){
    if(!editing)return;
    editing.q.removeAttribute('data-editing');
    editing=null;
    const text=saved;
    saved='';
    setText(text,focus);
  }
  function takeQueue(){
    const text=queued;
    queued=null;
    input.readOnly=false;
    return text;
  }
  function cancelQueue(focus=false){
    if(queued===null)return;
    setText(takeQueue(),focus);
  }
  function cancelMode(){
    if(editing)restoreEdit(true);
    else cancelQueue(true);
  }
  function update(note){
    const active=!!busy(), text=input.value.trim();
    const n=Array.from(text).length;
    const excess=n>limit;
    const waiting=queued!==null;
    const pending=!!editing && active;
    const updating=!!editing && !active;
    count.hidden=n<limit-80 && !excess;
    if(!count.hidden)count.textContent=excess ? t('Shorten by ','请精简 ')+(n-limit)+t(' characters',' 字') : n+' / '+limit;
    count.toggleAttribute('data-excess',excess);
    input.setAttribute('aria-invalid',String(excess));
    bar.hidden=!waiting&&!updating&&count.hidden;
    label.hidden=cancel.hidden=!waiting&&!updating;
    if(!waiting&&!updating)label.textContent="";
    if(waiting||updating){
      label.textContent=waiting?(isMessage(queued)?t('Review note after reply','回答后核对留言'):t('Next · ','待发送 · ')+queued):t('Editing question','编辑问题');
      const title=waiting?t('Return to draft','退回草稿'):t('Cancel edit','取消编辑');
      cancel.title=title;
      cancel.setAttribute('aria-label',title);
    }
    queue.hidden=!active || !text || waiting || pending;
    queue.disabled=excess;
    const name=note?t('Review note after this answer','回答后核对留言'):t('Send after this answer','回答后发送');
    queue.title=name;
    queue.setAttribute('aria-label',name);
    if(!queue.hidden)queue.textContent=note?t('Note','留言'):t('Next','待发');
    send.disabled=!active && (!text||excess);
    if(input.readOnly!==(waiting||pending))input.readOnly=waiting||pending;
    if(waiting)input.placeholder=t('Waiting for the current reply…','等待当前回复完成…');
    if(updating){
      send.title=t('Send edited question','发送修改后的问题');
      send.setAttribute('aria-label',send.title);
    }
  }
  function submit(){
    const raw=input.value;
    if(!raw.trim() || Array.from(raw.trim()).length>limit || composing || queued!==null)return;
    if(busy()){
      if(editing)return;
      queued=raw;
      setText('',false);
      return;
    }
    if(editing){
      // Do not turn an edit into a private note or overwrite another draft.
      if(isMessage(raw)){
        showNote(true,raw,true);
        return;
      }
      const {q,priorView}=editing;
      ask(raw,true,{node:q.nextElementSibling,questionNode:q,priorView,editing:true});
    }else ask(raw);
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy()&&event.submitter===send)stop();
    else submit();
  });
  input.addEventListener('compositionstart',()=>{composing=true;});
  input.addEventListener('compositionend',()=>{composing=false;refresh();});
  input.addEventListener('input',refresh);
  input.addEventListener('keydown',event=>{
    if(composing||event.isComposing||event.keyCode===229||event.repeat)return;
    if(event.key!=='Enter'||event.shiftKey)return;
    event.preventDefault();
    submit();
  });
  // A reply may finish between touch down and release. Never let a
  // gesture intended to stop one reply send a draft or stop the next.
  let press;
  send.addEventListener('pointerdown',()=>{press={job:busy()};});
  send.addEventListener('pointercancel',()=>{press=null;});
  send.addEventListener('keydown',event=>{
    if(event.key===' '||event.key==='Enter')press={job:busy(),key:true};
  });
  send.addEventListener('click',event=>{
    const start=press;
    press=null;
    if(start && (event.detail || start.key) && start.job!==busy())event.preventDefault();
  });
  queue.addEventListener('click',()=>{if(busy())submit();});
  cancel.addEventListener('click',cancelMode);
  return {
    update,restoreEdit,cancelQueue,cancelMode,
    // The question node and its edit marker travel with the detached thread.
    suspendEdit(){
      if(!editing)return;
      const state={editing,saved};
      editing=null;
      saved='';
      return state;
    },
    resumeEdit(state){
      if(state)({editing,saved}=state);
    },
    get waiting(){return queued!==null;},
    get inMode(){return !!editing||queued!==null;},
    edit(branch){
      if(busy()||queued!==null||editing)return;
      editing=branch;
      saved=input.value;
      branch.q.toggleAttribute('data-editing',true);
      setText(branch.q.firstChild.data);
    },
    afterReply(success){
      if(queued===null)return;
      if(!success){cancelQueue();return;}
      const next=takeQueue();
      // Keep a new note draft reachable if a different note is already open.
      if(isMessage(next))input.value=next;
      ask(next);
    }
  };
}
