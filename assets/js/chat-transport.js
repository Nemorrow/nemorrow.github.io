// Only message form handling and bounded conversation transport live on the client.
export const chatLimits = {bytes:96 * 1024, turns:128, answer:4096};

// Keep complete turns. When a very long thread approaches the transport budget,
// retain older questions and their paper order before dropping the oldest turns.
export function conversationHistory(turns) {
  const encoder = new TextEncoder();
  const size = value => encoder.encode(JSON.stringify(value)).length;
  const budget = chatLimits.bytes - 4096; // room for the latest 600-character question and envelope
  const history = turns.slice(-chatLimits.turns).map(turn => ({
    ...turn, answer:[...turn.answer].slice(0,chatLimits.answer).join('')
  }));
  let bytes=size(history);
  let compacted=turns.length!==history.length || history.some((turn,i)=>turn.answer!==turns[turns.length-history.length+i].answer);
  for (const turn of history) {
    if (bytes<=budget) break;
    bytes-=size(turn.answer)-2;
    turn.answer='';
    compacted=true;
  }
  while (bytes>budget) bytes-=size(history.shift())+1;
  return {history,compacted};
}

// Contact details are handled separately, before a question can reach the model.
const emailAddress = /[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+\s*@\s*[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;
export function contactEmail(text) {
  return text.normalize('NFKC').match(emailAddress)?.[0].replace(/\s/g,'') || '';
}

// Match a request at the start of a clause. A visitor asking how to contact
// someone, or asking for writing help, should stay in the conversation.
const enRequest = /^(?:(?:can|could|would|may|will) (?:i|we|you) |(?:(?:i|we)(?:['’]d| would) (?:like|love)|(?:i|we) (?:want|wish|need)) to )?(?:please )?(?:help me )?/i;
const zhRequest = /^(?:请问)?(?:我们|我|你)?(?:可不可以|可以|能不能|能否|能|想要|想|希望(?:你能)?|要)?(?:请你|请|麻烦你?)?(?:帮我|替我|通过你|让我)?(?:在这里|在这儿|在这|直接)?/;
// “给他留言说周五见” and “给他留言周五见” have no punctuation at the
// boundary. Accept an unmarked body only with an explicit addressee.
const zhNote = /^(?:(?:给|向)\s*)?(?:(雷诗叶|他|你|作者|博主|站长|Shiye(?: Lei)?)\s*)?(?:留(?:一下|个|一条)?言|留(?:个|一段|一条|条|一句|句)?(?:话|口信|消息)|带(?:个|一句|句)?话|留(?:一下|个)?邮箱|发(?:一封|个|条|一条)?(?:邮件|消息))(?:给(他|你|作者|博主|雷诗叶|Shiye(?: Lei)?))?/i;
function zhNoteLength(action) {
  const note = zhNote.exec(action);
  if (!note) return 0;
  const tail = action.slice(note[0].length);
  const marker = /^(?:说(?!明)|内容(?:是|为)|如下)/.exec(tail);
  if (marker) return note[0].length + marker[0].length;
  const end = /^(?:可以吗|行吗|好吗|吗|么|吧)?(?=$|[\s，。！？：,.:!?；;“「『"'])/.exec(tail);
  if (end) return note[0].length + end[0].length;
  if (!note[1] && !note[2]) return 0;
  if (/^(?:板|功能|这句话|这几个字|时应该|怎么写|如何写|要怎么|需要什么|会(?:发到|保存|公开|显示|被))/.test(tail)) return 0;
  return note[0].length;
}
const noteActions = [
  /^(?:转告|告诉|转达给?|转交给?|转给|带话给)\s*(?:雷诗叶|他(?!人)|Shiye(?: Lei)?)(?:一下)?/i,
  /^(?:转告|转交|转达)(?:一下)?(?=$|[\s，。！？：,.:!?])/,
  /^(?:联系(?:一下)?(?:雷诗叶|他|我)|让(?:他|雷诗叶)联系我|(?:和|与|跟)(?:他|雷诗叶)(?:取得)?联系)(?:吗|么|吧)?(?=$|[\s，。！？：,.:!?])/,
  /^(?:leave|take|send|pass(?: along| on)?|forward|relay) (?:(?:him|you|shiye(?: lei)?) )?(?:(?:a|an|this|my) )?(?:message|note|invitation|email)\b(?: (?:along |on )?(?:for|to) (?:him|you|shiye(?: lei)?)\b|(?! (?:along |on )?(?:to|for)\b))(?: (?:saying|that says|which says)\b)?/i,
  /^(?:i have )?(?:a )?(?:message|note) (?:for|to) (?:him|shiye(?: lei)?)\b/i,
  /^(?:tell (?:him|shiye(?: lei)?)|let (?:him|shiye(?: lei)?) know|(?:send|pass|forward|relay) (?:this|it)(?: along| on)? to (?:him|shiye(?: lei)?))\b(?: that\b)?/i,
  /^(?:(?:contact|email|message) (?:him|shiye(?: lei)?|you|me)|reach out to (?:him|shiye(?: lei)?)|(?:get in touch|connect) with (?:him|shiye(?: lei)?)|get in touch(?! with\b))\b/i
];
function notePrefix(text) {
  const action = text.replace(/^(?:你好|您好|hi\b|hello\b|toor\b)[，,！!\s]*/i,'')
    .replace(enRequest,'').replace(zhRequest,'').trimStart();
  const length = zhNoteLength(action);
  if (length) return text.length - action.length + length;
  for (const pattern of noteActions) {
    const match = action.match(pattern);
    if (match) return text.length - action.length + match[0].length;
  }
  return 0;
}
export function isMessage(text) {
  const normalized=text.normalize('NFKC').replace(/\b(?:pass|precision|recall)@(?:k|\d+)(?=\.(?:\s|\d+\b|$))/ig,'metric');
  // Even an address the inbox cannot validate must stay out of chat.
  if (/[^\s@]\s*@\s*[\p{L}\d-]+(?:\s*\.\s*[\p{L}\d-]+)+/u.test(normalized)) return true;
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
    if (/(?:说|内容是|内容为|如下|saying|says)$/.test(prefix)) return true;
    return !(advice && /联系|邮件|contact|email|get in touch/i.test(prefix));
  });
}

// Return an editable draft only. Do not alter the visitor's actual wording or
// invent a message when all they typed was a request to open the form.
export function messageDraft(text) {
  let message = text.trim();
  const email = contactEmail(message);
  if (email) {
    // Fold full-width ASCII one character at a time to retain string offsets.
    const address = message.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).match(emailAddress);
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
