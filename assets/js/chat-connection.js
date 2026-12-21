// Notes have a separate, explicit submit path. Never retry them here.
const publicChat='https://api.shiyelei.com/ask';
const localChat='http://127.0.0.1:4197/ask';
let lastWarm=-Infinity;

export function warmChat(endpoint,probe=false) {
  if(endpoint!==publicChat)return;
  if(!document.querySelector('link[data-chat-connect]')){
    const link=document.createElement('link');
    link.rel='preconnect';
    link.href=new URL(endpoint).origin;
    link.crossOrigin='anonymous';
    link.dataset.chatConnect='';
    document.head.append(link);
  }
  // Establish TLS on intent, not on every homepage visit. This empty HEAD
  // never enters the model, quota or contact paths. It's never awaited.
  if(!probe || performance.now()-lastWarm<45000 || navigator.connection?.saveData)return;
  lastWarm=performance.now();
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),4200);
  fetch(endpoint,{method:'HEAD',credentials:'omit',referrerPolicy:'no-referrer',
    redirect:'error',signal:controller.signal}).catch(()=>{}).finally(()=>clearTimeout(timer));
}

// All attempts belong to one submit gesture. Clients which cannot issue a
// unique id stay on a single connection. Never restart a generation to recover.
const handshakeMs=4500, quietMs=6500, noProgressMs=45000;
export function connectChat(endpoint,request,signal,activity,consume) {
  const supported=endpoint===publicChat || endpoint===localChat;
  const id=supported && globalThis.crypto?.randomUUID?.();
  const headers={'Content-Type':endpoint===publicChat?'text/plain;charset=UTF-8':'application/json'};
  if(id && consume)headers.Accept='text/event-stream';
  const options={method:'POST',mode:'cors',credentials:'omit',redirect:'error',
    referrerPolicy:'no-referrer',headers,body:JSON.stringify(id?{...request,requestId:id}:request)};
  const limit=id?(consume?3:2):1;
  return new Promise((resolve,reject)=>{
    const active=new Set();
    let attempts=0,settled=false,hedge,deadline,visible='',received=false;
    function finish(error,value,winner){
      if(settled)return;
      settled=true;
      clearTimeout(hedge);
      clearTimeout(deadline);
      signal.removeEventListener('abort',cancel);
      for(const item of active)if(item!==winner)item.abort();
      active.clear();
      if(error)reject(error);
      else resolve(value);
    }
    const cancel=()=>finish(signal.reason || new DOMException('Aborted','AbortError'));
    function schedule(ms){
      clearTimeout(hedge);
      if(attempts<limit && active.size<2)hedge=setTimeout(launch,ms);
    }
    function progress(){
      clearTimeout(deadline);
      deadline=setTimeout(()=>finish(Error('No answer progress')),noProgressMs);
      schedule(quietMs);
    }
    async function launch(){
      if(settled || attempts>=limit || active.size>=2)return;
      const current=new AbortController();
      active.add(current);
      attempts++;
      if(attempts>1 && !visible)activity('reconnecting');
      schedule(received?quietMs:handshakeMs);
      const live=()=>!settled && active.has(current);
      let response;
      try{
        response=await fetch(endpoint,{...options,signal:current.signal});
        if(!live()){void response.body?.cancel().catch(()=>{});return;}
        if(!response.ok && active.size>1){
          // A duplicate or denied extra connection must not kill a good one.
          active.delete(current);
          void response.body?.cancel().catch(()=>{});
          return;
        }
        if(!consume){finish(null,response,current);return;}
        if(!received && response.ok){received=true;progress();}
        const result=await consume(response,{
          phase(name){
            if(!live() || visible)return;
            if(name!=='answering')progress();
            activity(name);
          },
          append(text,show){
            if(!live())return;
            // A reattached stream starts at byte zero. It can only advance the
            // exact prefix already on screen, regardless of chunk boundaries.
            if(visible.startsWith(text))return;
            if(!text.startsWith(visible))throw Error('Inconsistent reply');
            visible=text;
            for(const other of active)if(other!==current){
              active.delete(other);
              other.abort();
            }
            progress();
            show(text);
          }
        });
        if(!live())return;
        if(result.text!==visible.trim())throw Error('Incomplete reply');
        finish(null,result,current);
      } catch(error){
        if(!live())return;
        active.delete(current);
        current.abort();
        // Only transport failures or truncated SSE are recoverable. A server
        // denial, malformed output or divergent prefix is never retried.
        const retryable=(!response || response.ok) &&
          (error instanceof TypeError || error?.message==='Incomplete response');
        if(active.size){
          if(retryable)schedule(quietMs);
          return;
        }
        if(retryable && attempts<limit){schedule(400);return;}
        finish(error);
      }
    }
    if(signal.aborted){cancel();return;}
    signal.addEventListener('abort',cancel,{once:true});
    progress();
    launch();
  });
}
