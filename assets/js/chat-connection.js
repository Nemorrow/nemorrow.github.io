// Only the chat client uses this transport. Notes have their own explicit
// submission path and must never be replayed by a network recovery attempt.
const publicChat='https://api.shiyelei.com/ask';
const localChat='http://127.0.0.1:4197/ask';

export function warmChat(endpoint) {
  if(endpoint!==publicChat || document.querySelector('link[data-chat-connect]'))return;
  const link=document.createElement('link');
  link.rel='preconnect';
  link.href=new URL(endpoint).origin;
  link.crossOrigin='anonymous';
  link.dataset.chatConnect='';
  document.head.append(link);
}

// At most one extra connection, only before receiving headers. The Worker
// atomically admits a request ID once, even across IP changes. A slow first
// connection may still own the answer when its sibling returns a duplicate.
export async function connectChat(endpoint,request,signal,activity) {
  const supported=endpoint===publicChat || endpoint===localChat;
  const id=supported && globalThis.crypto?.randomUUID?.();
  const body=JSON.stringify(id?{...request,requestId:id}:request);
  const type=endpoint===publicChat?'text/plain;charset=UTF-8':'application/json';
  const options={method:'POST',mode:'cors',credentials:'omit',redirect:'error',
    referrerPolicy:'no-referrer',headers:{'Content-Type':type},body};
  if(!id)return fetch(endpoint,{...options,signal});

  const controllers=[];
  async function attempt(){
    const own=new AbortController();
    controllers.push(own);
    const abort=()=>own.abort();
    if(signal.aborted)abort();
    else signal.addEventListener('abort',abort,{once:true});
    try {return await fetch(endpoint,{...options,signal:own.signal});}
    catch(error){
      if(signal.aborted)throw error;
      if(!(error instanceof TypeError))throw error;
      return null;
    }
  }
  const pause=ms=>new Promise((resolve,reject)=>{
    const stop=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
    if(signal.aborted)stop();
    else signal.addEventListener('abort',stop,{once:true});
  });
  let slow;
  const pending=attempt();
  const delay=new Promise(resolve=>{slow=setTimeout(()=>resolve('waiting'),10000);});
  let first;
  try{first=await Promise.race([pending,delay]);}finally{clearTimeout(slow);}
  if(first && first!=='waiting')return first;
  if(signal.aborted)throw signal.reason;
  activity('reconnecting');
  if(!first){
    await pause(400);
    const second=await attempt();
    if(!second)throw Error('network');
    return second;
  }
  const backup=attempt();
  const {response,index}=await Promise.race([pending,backup].map((p,index)=>p.then(response=>({response,index}))));
  if(response?.ok){
    controllers[1-index].abort();
    return response;
  }
  // Never replace a response with an error from the second connection.
  const both=await Promise.all([pending,backup]);
  const result=both.find(r=>r?.ok)||both.find(r=>r && r.status!==409)||both.find(Boolean);
  if(!result)throw Error('network');
  return result;
}
