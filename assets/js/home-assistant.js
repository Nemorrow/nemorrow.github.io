import { conversationHistory, isMessage, contactEmail, messageDraft } from './chat-transport.js';

const byId = id => document.getElementById('research-' + id);
const desk = byId('desk');
if (desk?.dataset.endpoint) init();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, action, className) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function external(label, url) {
  const a = element('a', '', label);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function titled(node, label) {
  node.title = label;
  node.setAttribute('aria-label', label);
}

async function streamReply(endpoint, request, signal, update) {
  const response = await fetch(endpoint, {
    method:'POST', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(request), signal
  });
  if (response.status===422) {
    const {error}=await response.json().catch(()=>({})) || {};
    throw Error(error==='use_contact' ? error : '422');
  }
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw Error(String(response.status));
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '', text = '', sources=[], paperFocus=[];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw Error('Incomplete response');
      pending += decoder.decode(chunk.value, {stream:true});
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]' && text.trim()) return {text:text.trim(), sources, paperFocus};
        if (!payload) continue;
        const event = JSON.parse(payload);
        if (Array.isArray(event.sources)) sources=event.sources;
        if (Array.isArray(event.paperFocus)) paperFocus=event.paperFocus;
        const part = event.choices?.[0]?.delta?.content;
        if (typeof part === 'string' && part) {
          text += part;
          update(text);
        }
      }
    }
  } finally { await reader.cancel().catch(() => {}); }
}

// Preserve code indentation and square-bracket indexing. Never interpret
// model output as HTML, executable code or link targets.
const codeSpans = /(`{3}[^\n]*\n[\s\S]*?`{3}|`[^`\n]+`)/g;
function outsideCode(text, fn) {
  return text.split(codeSpans).map((chunk,i)=>i%2 ? chunk : fn(chunk)).join('');
}
function prose(text, sources) {
  const answer = element('div', 'research-answer');
  let paragraph;
  for (const [i,part] of text.split(codeSpans).entries()) {
    if (i%2 && part.startsWith('```')) {
      const pre = element('pre');
      pre.append(element('code','',part.slice(part.indexOf('\n')+1,-3).replace(/\n$/,'')));
      answer.append(pre);
      paragraph = null;
      continue;
    }
    for (const [index,block] of part.split(/\n{2,}/).entries()) {
      if (index) paragraph = null;
      if (!paragraph && !block.trim()) continue;
      if (!paragraph) {
        paragraph = element('p');
        answer.append(paragraph);
      }
      if (i%2) {
        paragraph.append(element('code','',block.slice(1,-1)));
        continue;
      }
      for (const chunk of block.split(/(\*\*[^*\n]+\*\*|\[\d+\])/g)) {
        if (chunk.startsWith('**') && chunk.endsWith('**')) {
          paragraph.append(element('strong', '', chunk.slice(2, -2)));
        } else if (sources.length && /^\[\d+\]$/.test(chunk)) {
          const source = sources[Number(chunk.slice(1, -1)) - 1];
          if (!source) { paragraph.append(chunk); continue; }
          const link = external(chunk.slice(1,-1), source.url);
          link.className = 'research-citation';
          titled(link, chunk + ' ' + source.title + ' · ' + source.label);
          // Keep the citation with a short word or the last Han characters
          // without inserting non-breaking spaces in selected or copied text.
          const tail = paragraph.lastChild;
          const word = tail?.nodeType===3 && /(?:\b[\w-]{1,12}|[\u3400-\u9fff]{1,2})[ \t]*$/.exec(tail.data);
          if (word) {
            const group = element('span','research-cited');
            group.append(tail.splitText(word.index),link);
            paragraph.append(group);
          } else paragraph.append(link);
        } else paragraph.append(chunk);
      }
    }
  }
  return answer;
}

function init() {
  const launch = byId('launch'), close = byId('close'), reset = byId('new');
  const undo = byId('undo');
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';
  const form = byId('form'), input = byId('input'), send = byId('send');
  const scroll = desk.querySelector('.research-scroll'), thread = byId('thread');
  const latest = byId('latest');
  const latestLabel = latest.querySelector('span');
  const papers = new Map([...document.querySelectorAll('#publication-groups .publication-item[id^="paper-"]')]
    .map(el=>[el.id.slice(6),el]));
  const touch = matchMedia('(max-width:35em), (pointer:coarse)');
  const reduced = matchMedia('(prefers-reduced-motion:reduce)');
  const endpoint = desk.dataset.endpoint;
  const completed = new WeakMap();
  let opener, active, zh=false, opened=false, compacted=false;
  let previousChat, returnY, unread=false;
  const t = (en, cn) => zh ? cn : en;

  // The composer hands a private draft to this form before creating a chat turn.
  const note = byId('note'), chat = byId('chat'), resume = byId('resume'), back = byId('back');
  const noteForm = byId('note-form'), noteSend = byId('note-send'), mailto = byId('mailto');
  const email = byId('email'), message = byId('message'), status = byId('note-status');
  const preview = endpoint === 'http://127.0.0.1:4197/ask';
  const inbox = preview ? 'http://127.0.0.1:4197/contact' : desk.dataset.contact;
  let sending = false, noteState = '', retryId = '';

  function noteLabels() {
    back.textContent = t('Back to chat','返回对话');
    back.disabled = sending;
    resume.textContent = t('Resume draft','继续编辑留言');
    byId('note-title').textContent = t('Leave Shiye a note','给雷诗叶留言');
    if (mailto) {
      mailto.hidden = !!inbox && !['error','limit','forbidden','paused'].includes(noteState);
      mailto.textContent = t('Email Shiye ↗','直接发邮件 ↗');
    }
    byId('email-label').textContent = t('Your email','你的邮箱');
    byId('message-label').textContent = t('Message','留言内容');
    message.placeholder = t('Write your note here…', '想对雷诗叶说些什么…');
    byId('note-privacy').textContent = preview
      ? t('Saved on this Mac for 30 days. No email is sent.','预览仅在这台 Mac 上保留 30 天，不发送邮件。')
      : t('Only your email and note go to Shiye. Kept for 30 days on Cloudflare. Email Shiye to request deletion.',
          '仅提交邮箱和留言，不附带对话。留言在 Cloudflare 保留 30 天，可通过主页邮箱申请删除。');
    noteSend.textContent = sending ? t('Saving…','保存中…') : preview ? t('Save locally','保存到本机') : t('Send note','提交留言');
    const saved = noteState==='saved';
    noteForm.hidden = saved || !inbox;
    email.readOnly = message.readOnly = noteSend.disabled = sending;
    status.textContent = !inbox ? t('Use the email link to contact Shiye directly.', '请通过邮件直接联系雷诗叶。')
      : saved ? (preview ? t('Saved on this Mac for preview. No email was sent.', '测试留言已保存在这台 Mac 上，未发送邮件。')
        : t('Your note is in Shiye’s inbox. Thank you.', '留言已存入雷诗叶的收件箱，谢谢。'))
      : noteState==='invalid' ? t('Check your email and enter a message.', '请检查邮箱地址并填写留言。')
      : noteState==='forbidden' ? t('Notes are unavailable from this page. You can email Shiye directly.', '当前页面无法提交留言，可以直接发邮件。')
      : noteState==='blocked' ? t('Please remove sensitive details and revise your note.', '请去掉敏感信息，调整留言后再试。')
      : noteState==='paused' ? t('Notes are temporarily unavailable. Your draft is saved here for retry.', '留言服务暂不可用，草稿已保留，可以稍后重试。')
      : noteState==='limit' ? t('Please try again later or use email instead.', '请稍后再试，或直接发邮件。')
      : noteState==='error' ? t('Couldn’t confirm receipt. Your draft is here for retry.', '暂时无法确认是否收到，草稿已保留，可以重试。')
      : noteState==='existing' ? t('Your earlier draft is here. Your new text is still in the chat box.', '这里保留了之前的草稿，新内容仍在聊天输入框中。') : '';
  }
  function showNote(show, draft='') {
    if (sending || active) return;
    if (draft && inbox) {
      const fields = messageDraft(draft);
      if ((email.value && fields.email && fields.email!==email.value) ||
          (message.value && fields.message && fields.message!==message.value)) {
        noteState='existing';
      } else {
        if ((fields.email && !email.value) || (fields.message && !message.value)) retryId='';
        email.value ||= fields.email;
        message.value ||= fields.message;
        input.value = '';
        noteState = '';
      }
    }
    note.hidden = !show;
    chat.hidden = show;
    noteLabels();
    controls();
    if (!show) resize();
    checkLatest();
    const field = email.value ? message : email;
    const target = show ? (touch.matches || noteForm.hidden ? byId('note-title') : field) : touch.matches ? close : input;
    target.focus({preventScroll:true});
  }
  back.addEventListener('click',()=>showNote(false));
  resume.addEventListener('click',()=>showNote(true));
  noteForm.addEventListener('input',()=>{
    retryId='';
    if (noteState) { noteState=''; noteLabels(); }
  });
  email.addEventListener('keydown',event=>{
    if (event.key==='Enter' && !event.isComposing) {
      event.preventDefault();
      message.focus();
    }
  });
  noteForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if (sending || !inbox || note.hidden || noteForm.hidden || !noteForm.reportValidity()) return;
    if (!message.value.trim()) { noteState='invalid'; noteLabels(); message.focus(); return; }
    sending=true;
    noteState='';
    noteLabels();
    const stop = new AbortController();
    const timer = setTimeout(()=>stop.abort(),15000);
    try {
      retryId ||= crypto.randomUUID();
      const response=await fetch(inbox,{
        method:'POST', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal:stop.signal,
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:retryId,email:email.value.trim(),message:message.value.trim()})
      });
      if (!response.ok) {
        if (response.status===409) retryId='';
        noteState=({400:'invalid',403:'forbidden',422:'blocked',429:'limit',503:'paused'})[response.status] || 'error';
      } else {
        const data=await response.json();
        if (data.ok!==true || data.preview!==preview) throw Error('Unconfirmed');
        noteState='saved';
        noteForm.reset();
        retryId='';
      }
    } catch { noteState='error'; }
    finally {
      clearTimeout(timer);
      sending=false;
      noteLabels();
      if (!note.hidden && !desk.inert) status.focus({preventScroll:true});
    }
  });


  function resize() {
    if (!note.hidden) return;
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
    fitViewport();
  }
  function nearEnd() {
    return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 8;
  }
  function checkLatest() {
    const overflow = note.hidden && !scroll.hidden && scroll.scrollHeight - scroll.clientHeight > 8;
    latest.hidden = !overflow || nearEnd();
    const label = latest.hidden ? '' : t('Latest','最新消息');
    if (latestLabel.textContent !== label) latestLabel.textContent = label;
    // Reserve the same space for the landscape at both ends of a long thread.
    desk.toggleAttribute('data-scrollable',overflow);
    scroll.toggleAttribute('data-above',scroll.scrollTop > 4);
    scroll.toggleAttribute('data-below',!latest.hidden);
  }
  // The on-screen keyboard can shrink the visual viewport without resizing
  // the layout viewport. Adjust only on focus or resize, never on page scroll.
  const viewport = window.visualViewport;
  let frame;
  function fitViewport() {
    if (!opened || !viewport || viewport.scale !== 1) return;
    if (!touch.matches) {
      desk.style.removeProperty('--visible-height');
      desk.style.removeProperty('--composer-height');
      return;
    }
    desk.style.setProperty('--visible-height',viewport.height+'px');
    if (note.hidden) desk.style.setProperty('--composer-height',form.offsetHeight+'px');
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const field = document.activeElement;
      if (!opened || ![input,email,message].includes(field)) return;
      const box = (field===input ? form : field).getBoundingClientRect();
      const bottom = viewport.offsetTop + viewport.height - 12;
      const shift = Math.min(box.top - viewport.offsetTop - 8,box.bottom - bottom);
      if (shift > 1) window.scrollBy({top:Math.ceil(shift),behavior:'instant'});
    });
  }
  scroll.addEventListener('scroll',checkLatest,{passive:true});
  scroll.addEventListener('toggle',checkLatest,true);
  scroll.addEventListener('click',event=>{
    // A tap on a summary need not focus it. Only reveal user-opened sources.
    const details=event.target.closest('.research-sources > summary')?.parentElement;
    if (!details || details.open) return;
    requestAnimationFrame(()=>{
      if (!details.open || !details.isConnected) return;
      const box=details.getBoundingClientRect(), area=scroll.getBoundingClientRect();
      const delta=Math.min(box.bottom - area.bottom + 8,box.top - area.top - 4);
      if (delta>0) scroll.scrollBy({top:delta,behavior:reduced.matches?'instant':'smooth'});
    });
  });
  if (window.ResizeObserver) new ResizeObserver(checkLatest).observe(scroll);
  viewport?.addEventListener('resize',fitViewport);
  desk.addEventListener('focusin',fitViewport);
  window.addEventListener('resize',()=>{ if (opened) { resize(); checkLatest(); } });
  latest.addEventListener('click',()=>{
    scroll.scrollTo({top:scroll.scrollHeight,behavior:reduced.matches || active?'instant':'smooth'});
    (touch.matches ? scroll : input).focus({preventScroll:true});
  });
  function launchState() {
    const hint = opened ? t('Collapse chat','收起对话') : active ? t('Generating a reply','正在回答')
      : unread ? t('View reply','查看新回复') : !note.hidden ? t('Return to note','返回留言')
      : thread.childElementCount ? t('Resume chat','继续对话')
      : t('Open chat','展开对话');
    launch.title = hint + ' (' + shortcut + ')';
    launch.setAttribute('aria-label', 'Ask AI · ' + hint);
    launch.toggleAttribute('data-waiting', !opened && !!active);
    launch.toggleAttribute('data-unread', !opened && unread);
  }
  function controls() {
    resume.hidden = !note.hidden || !(email.value || message.value) || !!active;
    const privateNote = isMessage(input.value);
    send.disabled = !active && !input.value.trim();
    send.toggleAttribute('data-stop', !!active);
    titled(send, active ? t('Stop answer','停止回答') : privateNote ? t('Review your note','核对留言草稿') : t('Send question','发送问题'));
    privacy(privateNote);
    reset.hidden = !note.hidden || !thread.childElementCount;
    undo.hidden = !note.hidden || !previousChat;
    const placeholder = thread.childElementCount ? t('Ask a follow-up…','继续提问…')
      : t('Ask anything…','想了解什么？');
    if (input.placeholder !== placeholder) input.placeholder=placeholder;
  }
  function renderPrompt() {
    noteLabels();
    desk.setAttribute('aria-label',t('AI chat','AI 对话'));
    launchState();
    latest.setAttribute('aria-label',t('Jump to latest message','跳到最新消息'));
    reset.setAttribute('aria-label',t('New chat','新建对话'));
    undo.setAttribute('aria-label',t('Undo new chat','撤销新对话'));
    scroll.setAttribute('aria-label',t('Conversation','对话记录'));
    desk.lang = zh ? 'zh-CN' : 'en';

    close.setAttribute('aria-label',t('Collapse chat (Esc)','收起对话（Esc）'));
    input.setAttribute('aria-label',t('Your question','你的问题'));
    controls();
  }

  function privacy(privateNote=false) {
    const copy = privateNote
      ? (/[\u3400-\u9fff]/.test(input.value) ? '下一步先核对留言，内容不会发给 AI。' : 'Review a private draft next. It stays out of chat.')
      : compacted ? t('Earlier turns have been shortened.', '较早的对话内容已精简。') : '';
    const line=desk.querySelector('.research-privacy');
    line.hidden=!copy;
    if (line.textContent!==copy) line.textContent=copy;
  }

  // Only link source records provided separately by the server. Model
  // text, links in the chat transcript and code examples are never URLs.
  function sourceFor(ref) {
    if (!ref || !Number.isSafeInteger(ref.index) || ref.index<0 ||
        typeof ref.url!=='string' || ref.url.length>2048 || /[\s\\\p{Cc}\p{Cf}]/u.test(ref.url) ||
        typeof ref.title!=='string' || !ref.title.trim() || ref.title.length>512 ||
        (ref.paperId && !papers.has(ref.paperId))) return null;
    const {index,title,url,paperId}=ref;
    let target=papers.get(paperId);
    if (/^\.\/#[\w-]+$/.test(url)) {
      target=document.getElementById(url.slice(3));
      if (!target || desk.contains(target)) return null;
    } else if (/^\/files\/[\w.-]+\.pdf(?:#page=\d+)?$/.test(url)) {
      const page=url.split('#')[0];
      if (![...document.querySelectorAll('#publication-groups a[href]')].some(a=>a.getAttribute('href')===page)) return null;
    } else {
      if (!/^https:\/\//.test(url)) return null;
      try {
        const parsed=new URL(url);
        if (parsed.username || parsed.password || parsed.port ||
            !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(parsed.hostname) ||
            /\.(?:localhost|local|internal|invalid)$/.test(parsed.hostname)) return null;
      } catch {return null;}
    }
    const brief=s=>typeof s==='string'?s.slice(0,160):'';
    return {index,title,url,paperId,target,label:brief(ref.label),short:brief(ref.short),venue:brief(ref.venue)};
  }

  // A reply may cite e.g. [9], [3], [9] while containing only two source
  // records. Use the first mention to assign compact display numbers.
  function present(reply) {
    const byNumber=new Map();
    for (const ref of (reply.sources||[]).slice(0,64)) {
      const source=sourceFor(ref);
      if (source && !byNumber.has(source.index)) byNumber.set(source.index,source);
    }
    const used=new Map();
    const text=outsideCode(reply.text,part=>{
      if (!byNumber.size) return part;
      return part.replace(/\[(\d+(?:\s*[,，]\s*\d+)*)\]/g, (_,group)=>
        group.split(/[,，]/).map(key=>{
          const n=Number(key);
          if (!n || !byNumber.has(n)) return '';
          if (!used.has(n)) used.set(n,used.size+1);
          return '['+used.get(n)+']';
        }).join(''));
    });
    // For an explicit profile or statistics lookup the server may also
    // supply the requested link when the model omits its inline marker.
    // Leave the answer untouched and put those links after any cited ones.
    for (const index of byNumber.keys()) {
      if (index>0 && !used.has(index)) used.set(index,used.size+1);
    }
    const related=!used.size && byNumber.has(0);
    const sources=related?[byNumber.get(0)]:Array.from(used.keys(),n=>byNumber.get(n));
    return {text, sources, related};
  }

  function locate(target) {
    dismiss(() => {
      const link = target.querySelector('.publication-title a') || target;
      if (!link.matches('a, [tabindex]')) link.tabIndex = -1;
      link.focus({preventScroll:true});
      target.scrollIntoView({block:'center', behavior:reduced.matches ? 'instant' : 'smooth'});
      if (!reduced.matches) target.animate?.([{backgroundColor:'var(--venue-surface)'}, {backgroundColor:'transparent'}], {duration:1350});
    });
  }

  function finish(node, reply, chinese, label) {
    const localize = (en, cn) => chinese ? cn : en;
    const {text,sources,related}=present(reply);
    const answer=chinese?outsideCode(text,part=>part.replace(/[ \t]+([。！？、，])/g,'$1')):text;
    node.replaceChildren(prose(answer, related?[]:sources));
    const refs = element('div','research-references');
    for (const [i, source] of sources.entries()) {
      const row = element('div', 'research-ref');
      const name = source.short || source.title.replace(/^Shiye Lei · /,'');
      const title = related ? name : '[' + (i+1) + '] ' + name;
      const go = source.target ? button(title, () => locate(source.target)) : element('div','research-ref-title', title);
      if (source.target) go.title = localize('Find on page · ', '在主页中定位 · ') + source.title;
      const prefix = source.venue && source.venue.split(' ')[0] + ' · ';
      const detail = prefix && source.label?.startsWith(prefix) ? source.label.slice(prefix.length) : source.label;
      const metadata = [source.venue, detail].filter(Boolean).join(' · ');
      if (metadata) go.append(element('span','',metadata));
      if (!source.target) row.classList.add('research-ref-link');
      const caption = /^PDF|^Code|^Poster/.test(source.label)?source.label.split(' ')[0]:localize('Open','打开');
      const open = external(caption + ' ↗', source.url);
      titled(open, [source.title,metadata].filter(Boolean).join(' · '));
      row.append(go,open);
      refs.append(row);
    }
    const actions = element('div','research-answer-tools');
    if (sources.length) {
      const disclosure = element('details','research-sources');
      const count = related ? localize('Related paper','相关论文')
        : localize(sources.length + (sources.length===1 ? ' source' : ' sources'), sources.length + ' 条出处');
      disclosure.append(element('summary','',count),refs);
      disclosure.open = !related && sources.length<=3 && sources.every(s=>!s.paperId);
      actions.append(disclosure);
    }
    const copyLabel = localize('Copy','复制');
    let copyTimer;
    const copy = button(copyLabel, async () => {
      const urls = sources.map((s,i) => (related?'':'['+(i+1)+'] ')+[s.title,s.label,new URL(s.url,location.href).href].filter(Boolean).join(' · '));
      try {
        await navigator.clipboard.writeText([outsideCode(answer,s=>s.replaceAll('**','')),...urls].join('\n\n'));
        copy.textContent = localize('Copied','已复制');
        copy.setAttribute('data-copied','');
      } catch {
        const selection = window.getSelection();
        selection?.selectAllChildren(node.firstElementChild);
        copy.textContent = localize('Selected','已选中');
      }
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copy.removeAttribute('data-copied');
        copy.textContent = copyLabel;
      }, 1800);
    }, 'research-copy');
    copy.setAttribute('aria-live','polite');
    actions.prepend(copy);
    if (label) actions.append(element('span','',label));
    node.append(actions);
    node.removeAttribute('aria-busy');
    node.querySelector('.research-answer').lang = chinese ? 'zh-CN' : 'en';
    const plain=outsideCode(answer,part=>
      (sources.length && !related ? part.replace(/[ \t]*\[\d+\]/g,'') : part).replaceAll('**','')).trim();
    const ids=reply.paperFocus?.length ? reply.paperFocus : sources.map(s=>s.paperId);
    return {answer:plain,papers:[...new Set(ids.filter(id=>papers.has(id)))].slice(0,3)};
  }

  function abort() {
    if (!active) return;
    const {node,controller,partial,chinese} = active;
    controller.abort();
    if (active.frame) cancelAnimationFrame(active.frame);
    const stopped = chinese ? '已停止' : 'Stopped';
    if (partial?.trim()) {
      finish(node, {text:partial.trim()}, chinese, stopped);
    } else {
      node.replaceChildren(element('p','research-progress',stopped));
      node.removeAttribute('aria-busy');
    }
    active = null;
    controls();
    checkLatest();
  }
  async function ask(raw, retry=false) {
    const question = raw.trim();
    if (active || !question || !note.hidden) return;
    const english = /(?:用|换成|改成)英(?:文|语)|\bin english\b/i.test(question);
    const chinese = !english && (/[\u3400-\u9fff]/.test(question) || /\bin chinese\b/i.test(question) || (zh && !/[a-z]/i.test(question)));
    if (zh !== chinese) { zh=chinese; renderPrompt(); }
    if (isMessage(question)) {
      showNote(true,question);
      return;
    }
    thread.querySelector('.research-retry')?.remove();
    previousChat = null;
    const turns = [...thread.querySelectorAll('.research-question')].map(node=>completed.get(node)).filter(Boolean);
    const memory = conversationHistory(turns);
    compacted=memory.compacted;
    const request = {question,scope:'',history:memory.history,lang:chinese?'zh':'en'};
    const questionNode = element('p','research-question',question);
    const node = element('article','research-response');
    node.setAttribute('aria-busy','true');
    scroll.hidden = false;
    thread.append(questionNode,node);
    if (!retry) input.value = '';
    resize();
    const job = {node,controller:new AbortController(),chinese};
    active = job;
    controls();
    if (touch.matches) input.blur();
    else input.focus({preventScroll:true});
    // Keep the question in view for a long reply. If the visitor scrolls
    // past it to the bottom, follow the rest of the incoming answer.
    const pin = () => {
      const start = Math.max(0, questionNode.offsetTop - 14);
      scroll.scrollTop = scroll.scrollTop > start+2 ? scroll.scrollHeight : start;
      checkLatest();
    };
    const status = element('p', 'research-progress', chinese?'正在回答':'Thinking');
    const draft = element('div','research-answer');
    draft.lang = chinese ? 'zh-CN' : 'en';
    node.append(status,draft);
    pin();
    const paint = () => {
      job.frame = null;
      if (active !== job) return;
      const atEnd = nearEnd();
      status.hidden = true;
      // Source numbers are assigned once the complete answer is available.
      const partial = outsideCode(job.partial,part=>part
        .replace(/[ \t]*\[[\d,， ]*(?:\]|$)/g,'')
        .replace(/\*\*[^*\n]+\*\*|\*\*|\*$/g,match=>match.length>2 ? match : ''));
      const next = prose(partial,[]);
      // Leave completed paragraphs in place while the final one grows.
      let i=0;
      while (draft.children[i]?.isEqualNode(next.children[i] || null)) i++;
      while (draft.children.length>i) draft.lastChild.remove();
      draft.append(...Array.from(next.children).slice(i));
      if (atEnd) pin();
      else checkLatest();
    };
    const timeout=setTimeout(()=>job.controller.abort(),105000);
    let reply, failure;
    try {
      reply = await streamReply(endpoint, request, job.controller.signal, text => {
        if (active !== job) return;
        job.partial = text;
        job.frame ??= requestAnimationFrame(paint);
      });
    } catch (err) {
      failure = err.message;
    } finally {
      clearTimeout(timeout);
      if (job.frame) cancelAnimationFrame(job.frame);
    }
    if (active !== job) return;
    const stay = nearEnd();
    active = null;
    unread = !opened;
    launchState();
    if (reply) {
      const {answer,papers} = finish(node,reply,chinese);
      if (!contactEmail(answer)) completed.set(questionNode,{question,answer,papers});
    } else {
      if (job.partial?.trim()) {
        finish(node,{text:job.partial.trim()},chinese);
      } else {
        node.replaceChildren();
        node.removeAttribute('aria-busy');
      }
      const reason = failure==='403' ? t('Chat is unavailable from this page.', '当前页面无法使用在线对话。')
        : failure==='use_contact' ? t('Type “Leave Shiye a note” to open a private form.', '输入“给雷诗叶留言”打开独立留言框。')
        : failure==='422' ? t('Please rephrase and leave out sensitive details.', '请换个问法，并去掉敏感信息。')
        : failure==='429' ? t('Limit reached. Please try again later.', '已达限额，请稍后再试。')
        : job.partial?.trim() ? t('Reply interrupted.', '回答中断。')
        : t('Chat temporarily unavailable.', '对话暂时不可用。');
      const alert=element('p','research-alert',reason);
      if (!['403','422','use_contact','429'].includes(failure)) {
        alert.append(button(t('Retry','重试'),()=>{
          if (active || !note.hidden || node!==thread.lastElementChild) return;
          node.remove();
          questionNode.remove();
          ask(question,true);
        },'research-retry'));
      }
      node.append(alert);
    }
    controls();
    if (stay) pin();
    else checkLatest();
  }

  function openDesk(trigger, fromShortcut=false) {
    if (opened || document.querySelector('dialog[open]')) return;
    opener=trigger;
    returnY = fromShortcut && launch.getBoundingClientRect().bottom < 0 ? window.scrollY : null;
    unread=false;
    opened=true;
    desk.inert=false;
    desk.removeAttribute('inert');
    desk.setAttribute('aria-hidden','false');
    launch.setAttribute('aria-expanded','true');
    renderPrompt();
    resize();
    checkLatest();
    if (launch.getBoundingClientRect().top<0) window.scrollTo({top:0,behavior:reduced.matches?'instant':'smooth'});
    if (!touch.matches) (note.hidden ? input : byId('note-title')).focus({preventScroll:true});
  }
  function dismiss(after) {
    if (!opened) return;
    opened=false;
    if (!after) opener?.focus({preventScroll:true});
    desk.inert=true;
    desk.setAttribute('inert','');
    desk.setAttribute('aria-hidden','true');
    launch.setAttribute('aria-expanded','false');
    launchState();
    if (location.hash==='#ask') history.replaceState(history.state,'',location.pathname + location.search);
    const y = returnY;
    returnY = null;
    if (!after && y!=null) after=()=>window.scrollTo({top:y,behavior:reduced.matches?'instant':'smooth'});
    if (after) {
      if (reduced.matches) after();
      else setTimeout(()=>{ if (!opened) after(); },270);
    }
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (active) abort();
    else ask(input.value);
  });
  input.addEventListener('input', () => { resize(); controls(); });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229 || event.repeat) return;
    event.preventDefault();
    if (!active) ask(input.value);
  });
  reset.addEventListener('click', () => {
    if (reset.hidden) return;
    abort();
    // A single in-memory undo. Detached turns cannot enter a new request.
    previousChat = {nodes:[...thread.children],draft:input.value,top:scroll.scrollTop,compacted,zh};
    compacted=false;
    input.value = '';
    thread.replaceChildren();
    scroll.hidden = true;
    checkLatest();
    resize(); controls();
    scroll.scrollTop = 0;
    if (!touch.matches) input.focus({preventScroll:true});
    else undo.focus({preventScroll:true});
  });
  undo.addEventListener('click', () => {
    if (!previousChat || undo.hidden) return;
    const saved = previousChat;
    previousChat = null;
    zh=saved.zh;
    compacted=saved.compacted;
    thread.replaceChildren(...saved.nodes);
    scroll.hidden=false;
    input.value ||= saved.draft;
    renderPrompt();
    resize();
    scroll.scrollTop=saved.top;
    checkLatest();
    (touch.matches ? reset : input).focus({preventScroll:true});
  });
  close.addEventListener('click', () => dismiss());
  launch.addEventListener('click',()=>opened ? dismiss() : openDesk(launch));
  launch.hidden=false;
  launchState();
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if(event.key==='Escape' && opened && (desk.contains(event.target) || event.target===launch)) {
      event.preventDefault();
      if (!note.hidden) showNote(false);
      else dismiss();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k' || event.repeat) return;
    event.preventDefault();
    if (opened) dismiss();
    else openDesk(document.activeElement === document.body ? launch : document.activeElement,true);
  });
  const openAnchor=()=>{ if (location.hash==='#ask') openDesk(launch); };
  window.addEventListener('hashchange',openAnchor);
  openAnchor();
}
