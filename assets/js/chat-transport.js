// Only message form handling and bounded conversation transport live on the client.
export const chatLimits = {bytes:96 * 1024, turns:128, answer:4096};

// Keep short exchanges intact. Under pressure keep recent turns, the opening
// brief, and older replies related to the new question. Always preserve order.
// All ranking happens in this page; no conversation storage or extra request.
function terms(text) {
  const tokens=text.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\d_]+/gu)||[];
  const out=new Set();
  for(const word of tokens){
    if(/^\p{Script=Han}/u.test(word)) {
      const chars=Array.from(word);
      for(let i=1;i<chars.length;i++)out.add(chars[i-1]+chars[i]);
    } else if(word.length>2||/^\d+$/.test(word))out.add(word);
  }
  return out;
}
const cutMark='\n[…]\n';
function shorten(text,limit) {
  const points=Array.from(text);
  if(points.length<=limit)return text;
  const end=Math.floor(limit/3);
  return points.slice(0,limit-end-cutMark.length).join('')+cutMark+points.slice(-end).join('');
}
export function conversationHistory(turns,question='') {
  const encoder = new TextEncoder();
  const size = value => encoder.encode(JSON.stringify(value)).length;
  const budget = chatLimits.bytes - 4096;
  const history=turns.slice(-chatLimits.turns).map(t=>({...t,answer:shorten(t.answer,chatLimits.answer)}));
  let compacted=history.length!==turns.length || history.some((turn,i)=>turn.answer!==turns[turns.length-history.length+i].answer);
  let bytes=size(history);
  if(bytes<=budget)return {history,compacted};
  const query=terms(question);
  const freq=new Map();
  const ranked=history.map((turn,i)=>{
    const hits=[...terms(turn.question+' '+turn.answer)].filter(w=>query.has(w));
    for(const w of hits)freq.set(w,(freq.get(w)||0)+1);
    return {turn,i,hits};
  });
  for(const row of ranked){
    const overlap=row.hits.reduce((sum,w)=>sum+1/freq.get(w),0);
    row.score=(row.i>=history.length-3?100:0)+(row.i===0?2:0)+Math.min(10,overlap)+row.i/history.length;
  }
  ranked.sort((a,b)=>a.score-b.score);
  // Drop verbose middle sections before discarding an older answer.
  for(const limit of [192,0]){
    for(const {turn,i} of ranked) {
      if(bytes<=budget)break;
      if(i>=history.length-3)continue;
      const trimmed=limit?shorten(turn.answer,limit):'';
      bytes-=size(turn.answer)-size(trimmed);
      turn.answer=trimmed;
    }
  }
  const drop=new Set();
  for(const {turn} of ranked){
    if(bytes<=budget)break;
    bytes-=size(turn)+1;
    drop.add(turn);
  }
  return {history:history.filter(t=>!drop.has(t)),compacted:true};
}

// Contact details are handled separately, before a question can reach the model.
const emailAddress = /[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+\s*@\s*[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;
export function contactEmail(text) {
  return text.normalize('NFKC').match(emailAddress)?.[0].replace(/\s/g,'') || '';
}

// Keep the character offsets of the original draft while matching full-width input.
const asciiWidth=text=>text.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).replace(/　/g,' ');

// Match a request at the start of a clause. A visitor asking how to contact
// someone, or asking for writing help, should stay in the conversation.
const enRequest = /^(?:(?:can|could|would|may|will) (?:i|we|you) |(?:(?:i|we)(?:['’]d| would) (?:like|love)|(?:i|we) (?:want|wish|need)) to )?(?:please )?(?:help me )?/i;
const zhRequest = /^(?:请问)?(?:我们|我|你)?(?:可不可以|可以|能不能|能否|能|想要|想|希望(?:你能)?|要)?(?:请你|请|麻烦你?)?(?:帮我|替我|通过你|让我)?(?:在这里|在这儿|在这|直接)?/;
// “给他留言说周五见” and “给他留言周五见” have no punctuation at the
// boundary. Accept an unmarked body only with an explicit addressee.
const zhNote = /^(?:(?:给|向)\s*)?(?:(雷诗叶|他|你|作者|博主|站长|Shiye(?: Lei)?)\s*)?(?:留(?:一下|个|一条)?言|留(?:个|一段|一条|条|一句|句)?\s*(?:话|口信|消息|message\b|note\b)|带(?:个|一句|句)?话|留(?:一下|个)?邮箱|发(?:一封|封|个|条|一条)?\s*(?:邮件|消息|e-?mail\b|message\b))(?:给(他|你|作者|博主|雷诗叶|Shiye(?: Lei)?))?/i;
const noteHelp=/^(?:的话)?(?:需要(?:填(?:写)?|提供)?(?:什么|哪些)(?:信息|内容|资料)?|怎么操作)$/;
function zhNoteLength(action) {
  const note = zhNote.exec(action);
  if (!note) return 0;
  const tail = action.slice(note[0].length);
  const marker = /^(?:说(?!明)|内容(?:是|为)|如下)/.exec(tail);
  if (marker) return note[0].length + marker[0].length;
  const end = /^(?:\s*(?:可以吗|行吗|好吗|吗|么|吧))?(?=$|[\s，。！？：,.:!?；;“「『"'])/.exec(tail);
  if (end) return note[0].length + end[0].length;
  if (!note[1] && !note[2]) return 0;
  if (noteHelp.test(tail) || /^(?:板|功能|的?(?:窗口|入口|按钮|表单|框)|这句话|这几个字|时应该|(?:应该|该)?(?:怎么|如何)写|要怎么|需要什么|后?会(?:发到|保存|公开|显示|被))/.test(tail)) return 0;
  return note[0].length;
}
const noteActions = [
  /^(?:转告|告诉|转达给?|转交给?|转给|带话给)\s*(?:雷诗叶|他(?!人)|Shiye(?: Lei)?)(?:一下)?/i,
  /^(?:转告|转交|转达)(?:一下)?(?=$|[\s，。！？：,.:!?])/,
  /^(?:联系(?:一下)?(?:雷诗叶|他|我)|让(?:他|雷诗叶)联系我|(?:和|与|跟)(?:他|雷诗叶)(?:取得)?联系)(?:吗|么|吧)?(?=$|[\s，。！？：,.:!?])/,
  /^(?:leave|take|send|pass(?: along| on)?|forward|relay) (?:(?:him|you|shiye(?: lei)?) )?(?:(?:a|an|this|my) )?(?:message|note|invitation|e-?mail)\b(?: (?:along |on )?(?:for|to) (?:him|you|shiye(?: lei)?)\b|(?! (?:along |on )?(?:to|for)\b))(?: (?:saying|that says|which says)\b)?/i,
  /^(?:i have )?(?:a )?(?:message|note) (?:for|to) (?:him|shiye(?: lei)?)\b/i,
  /^(?:tell (?:him|shiye(?: lei)?)|let (?:him|shiye(?: lei)?) know|(?:send|pass|forward|relay) (?:this|it)(?: along| on)? to (?:him|shiye(?: lei)?))\b(?: that\b)?/i,
  /^(?:(?:contact|e-?mail|message) (?:him|shiye(?: lei)?|you|me)|reach out to (?:him|shiye(?: lei)?)|(?:get in touch|connect) with (?:him|shiye(?: lei)?)|get in touch(?! with\b))\b/i
];
function notePrefix(text) {
  const action = asciiWidth(text).replace(/^(?:你好|您好|hi\b|hello\b|toor\b)[，,！!\s]*/i,'')
    .replace(/^给(?=可以给)/,'')
    .replace(enRequest,'').replace(zhRequest,'').trimStart();
  const length = zhNoteLength(action);
  if (length) return text.length - action.length + length;
  const relay=action.replace(/^(?:给|向)\s*(?:雷诗叶|他|Shiye(?: Lei)?)\s*(?=(?:leave|send|pass|forward|relay)\b)/i,'');
  for (const pattern of noteActions) {
    const match = relay.match(pattern);
    if (!match) continue;
    const tail=relay.slice(match[0].length);
    if (relay!==action && /^\s*(?:怎么写|如何写|会保存多久|会公开吗|在哪[儿里])\s*$/.test(tail)) return 0;
    const particle=/^\s*(?:可以吗|吗|么|吧)(?=$|[\s。:,.!?;])/.exec(tail);
    return text.length - tail.length + (particle?.[0].length || 0);
  }
  return 0;
}
export function isMessage(text) {
  const normalized=text.normalize('NFKC').replace(/\b(?:pass|precision|recall)@(?:k|\d+)(?=\.(?:\s|\d+\b|$))/ig,'metric');
  // Even an address the inbox cannot validate must stay out of chat.
  if (/[^\s@]\s*@\s*[\p{L}\d-]+(?:\s*\.\s*[\p{L}\d-]+)+/u.test(normalized)) return true;
  // A bare question about being able to contact the host still offers a
  // choice of channels. Never apply this exception when a body is present.
  if (/^(?:can|may|could) (?:i|we) (?:contact|e-?mail) (?:him|shiye(?: lei)?)\s*[?.!]*$/i.test(normalized.trim())) return false;
  // "I want to contact him, what's his email?" is a question. Never apply
  // that exception to a note's body, which might itself contain a question.
  const advice = /(?:怎么|如何).{0,5}(?:写|联系)|(?:帮我|请).{0,5}(?:起草|润色|写一封)|邮箱(?:是什么|是多少)|\b(?:draft|compose|proofread)\b|\bwhat(?:['’]s| is) (?:his|shiye(?: lei)?['’]s) email\b/i.test(normalized.split(/[:\n]/,1)[0]);
  const clauses = normalized.split(/([。！？，、；：,.!?:;\n]|\band (?=(?:i|we)\b))/i);
  return clauses.some((clause,i)=>{
    if (i%2) return false; // Keep the delimiter so “留言：怎么写？” stays private.
    const part = clause.trim(), end = notePrefix(part);
    if (!end) return false;
    if (end===part.length && clauses[i+1]===',' && /(?:留言|留个言|留一条消息)$/.test(part)
        && /^(?:应该|该|要)?(?:怎么|如何)写(?:呢|才好)?[?。.!]*$/.test(clauses.slice(i+2).join('').trim())) return false;
    const prefix = part.slice(0,end);
    if (end < part.length || clauses[i+1]===':' || /(?:说|内容是|内容为|如下|saying|says)$/.test(prefix)) return true;
    return !(advice && /联系|邮件|contact|e-?mail|get in touch/i.test(prefix));
  });
}

// Return an editable draft only. Do not alter the visitor's actual wording or
// invent a message when all they typed was a request to open the form.
export function messageDraft(text) {
  let message = text.trim();
  const email = contactEmail(message);
  if (email) {
    const address = asciiWidth(message).match(emailAddress);
    if (address) {
      const before = message.slice(0,address.index)
        .replace(/(?:(?:我的?)?(?:联系)?邮箱(?:地址)?(?:是|为)?|\b(?:my )?e-?mail(?: address)?(?: is)?)\s*[:：]?\s*$/i,'')
        .replace(/[，,、；;\s]+$/,'');
      const after = message.slice(address.index+address[0].length).replace(/^[\s，,。.;；]+/,'');
      message = [before,after].filter(Boolean).join('\n');
    }
  }
  const prefix = notePrefix(message);
  if (prefix) message=message.slice(prefix).replace(/^[\s，。！？：、,.:!?;；]+/,'')
    .replace(/^内容(?:是|为)\s*[:：]\s*/,'')
    .replace(/^(?:可以吗|可以么|好吗|行吗|please|here)[。！？.!?]*$/i,'');
  return {email,message};
}
