// A version owns its question, rendered reply and subsequent branch. Only the
// branch currently in the DOM is used to build model input. No persistent log.
export function turnHistory({thread,scroll,completed,edit,regenerate,changed,canChange}) {
  const branches=new WeakMap();
  const action=(name,label,onClick)=>{
    const b=document.createElement('button');
    b.type='button';
    b.className='research-'+name+' turn-icon';
    b.setAttribute('aria-label',label);
    b.title=label;
    b.addEventListener('click',onClick);
    return b;
  };
  function create(question,priorView,localize){
    const q=document.createElement('p');
    q.className='research-question';
    const branch={q,priorView,versions:[],current:-1};
    const pen=action('edit',localize('Edit question','编辑问题'),()=>{
      if(canChange())edit(branch);
    });
    q.append(document.createTextNode(question),pen);
    branches.set(q,branch);
    return q;
  }

  function mount(branch,index,keepFocus=false){
    const {q,versions}=branch;
    const old=versions[branch.current], next=versions[index];
    if(old && old!==next){
      // Detach the branch before swapping the answer. Retain its DOM (code
      // scroll position, controls and follow-ups) rather than replay requests.
      old.tail=[];
      while(old.node.nextElementSibling){
        const child=old.node.nextElementSibling;
        old.tail.push(child);
        child.remove();
      }
      old.node.replaceWith(next.node);
      for(const el of next.tail)el.setAttribute('data-restored','');
      next.node.after(...next.tail);
      next.tail=[];
    }
    branch.current=index;
    q.firstChild.data=next.question;
    const editButton=q.querySelector('button');
    editButton.title=next.localize('Edit question','编辑问题');
    editButton.setAttribute('aria-label',editButton.title);
    if(next.entry)completed.set(q,next.entry);
    else completed.delete(q);
    const actions=next.node.querySelector('.research-answer-tools');
    if(!actions)return;
    actions.hidden=!actions.children.length&&versions.length===1;
    const {localize:l}=next;
    actions.querySelector('.research-versions')?.remove();
    if(versions.length===1)return;
    const pager=document.createElement('div');
    pager.className='research-versions';
    pager.setAttribute('role','group');
    pager.setAttribute('aria-label',l('Answer versions','回答版本'));
    const count=document.createElement('span');
    count.textContent=(index+1)+' / '+versions.length;
    count.setAttribute('aria-live','polite');
    const jump=offset=>{
      if(!canChange() || !q.isConnected)return;
      const start=q.offsetTop;
      const position=scroll.scrollTop;
      mount(branch,index+offset,true);
      changed(branch);
      scroll.scrollTop=Math.min(position,Math.max(0,start-14));
    };
    const prev=action('prev',l('Previous version','上一版'),()=>jump(-1));
    const forward=action('next',l('Next version','下一版'),()=>jump(1));
    prev.disabled=index===0;
    forward.disabled=index===versions.length-1;
    pager.append(prev,count,forward);
    actions.append(pager);
    if(keepFocus){
      const forwardMove=versions.indexOf(old)<index;
      const desired=forwardMove?forward:prev;
      (desired.disabled?(forwardMove?prev:forward):desired).focus({preventScroll:true});
    }
  }
  function save(q,version){
    const branch=branches.get(q);
    const {node,localize:l}=version;
    if(!node.querySelector('.research-answer-tools')){
      const actions=document.createElement('div');
      actions.className='research-answer-tools';
      node.append(actions);
    }
    if(version.entry && !version.contact && !version.stopped){
      const again=action('regenerate',l('Regenerate','重新生成'),()=>{
        if(canChange() && thread.lastElementChild===node)regenerate(branch,again);
      });
      version.again=again;
      node.querySelector('.research-answer-tools').append(again);
    }
    version.tail=[];
    branch.versions.push(version);
    mount(branch,branch.versions.length-1);
  }
  function before(q){
    const list=[];
    for(const el of thread.querySelectorAll('.research-question')){
      if(el===q)break;
      const entry=completed.get(el);
      if(entry)list.push(entry);
    }
    return list;
  }
  function last(){
    const branch=branches.get(thread.lastElementChild?.previousElementSibling);
    return branch?.versions[branch.current];
  }
  function syncLatest(){
    const version=last();
    for(const b of thread.querySelectorAll('.research-regenerate')){
      if(b!==version?.again)b.remove();
    }
    if(version?.again && !version.again.isConnected){
      version.node.querySelector('.research-answer-tools').insertBefore(version.again,version.node.querySelector('.research-versions'));
    }
  }
  return {create,save,before,last,syncLatest};
}
