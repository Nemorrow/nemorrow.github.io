import { warmChat, connectChat } from './chat-connection.js?v=2';
import { setupFocus } from './chat-focus.js?v=1';
import { enhanceReading } from './chat-reading.js?v=1';
import { composer, questionLimit } from './chat-compose.js?v=2';
import { turnHistory } from './chat-versions.js?v=1';
import { outsideNotation, maskMath, prepareMath } from './chat-math.js?v=3';
import { conversationHistory, isMessage, contactEmail, messageDraft } from './chat-transport.js?v=toor-7';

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

async function streamReply(endpoint, request, signal, update, activity) {
  // Browser-only numeric durations, one sample per stage. Never send
  // question text, IDs or client timing beacons to the site.
  const start=performance.now();
  function measure(stage){
    try {
      const name='toor:'+stage;
      performance.clearMeasures(name);
      performance.measure(name,{start,end:performance.now()});
    } catch { /* Optional User Timing support. */ }
  }
  let headers=false,measured=false;
  function show(text) {
    if(!measured && text.trim()){ measure('first-text'); measured=true; }
    update(text);
  }
  const reply=await connectChat(endpoint,request,signal,activity,async(response,attempt)=>{
    if(!headers){measure('headers');headers=true;}
    attempt.phase('answering');
    return readAnswer(response,attempt,show);
  });
  measure('complete');
  return reply;
}

async function readAnswer(response, attempt, show) {
  if (response.status===422) {
    const {error}=await response.json().catch(()=>({})) || {};
    throw Error(error==='use_contact' ? error : '422');
  }
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw Error(String(response.status));
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '', text = '', links=[], paperFocus=[], contact;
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
        if (payload === '[DONE]' && text.trim()) {
          return {text:text.trim(),links,paperFocus,contact};
        }
        if (!payload) continue;
        const event = JSON.parse(payload);
        // Visible prose is append-only. If a future backend breaks that
        // contract, keep the committed prefix and offer a manual continuation.
        if (event.web && text.trim()) throw Error('Interrupted stream');
        if (typeof event.web === 'string') attempt.phase(event.web);
        if (event.contact==='contact' || event.contact==='note') contact=event.contact;
        if (Array.isArray(event.links)) links=event.links;
        if (Array.isArray(event.paperFocus)) paperFocus=event.paperFocus;
        const part = event.choices?.[0]?.delta?.content;
        if (typeof part === 'string' && part) {
          text += part;
          attempt.append(text,show);
        }
      }
    }
  } finally { await reader.cancel().catch(() => {}); }
}

// Preserve code indentation and square-bracket indexing. Never interpret
// model output as HTML, executable code or link targets.
// Preserve dates, indexing (x[1]) and numeric lists or intervals such as [1, 2].
const footnotes = /(?:[ \t]+|(?<![\w]))\[[1-9]\d{0,2}\]/g;
function answerText(text, chinese, partial=false) {
  return outsideNotation(text,part=>{
    let clean=part.replace(footnotes,'');
    if (partial) clean=clean.replace(/[ \t]*\[[\d,， ]*$/,'')
      .replace(/\*\*[^*\n]+\*\*|\*\*|\*$/g,match=>match.length>2 ? match : '');
    return chinese ? clean.replace(/[ \t]+([。！？、，])/g,'$1') : clean;
  },partial).trim();
}
function inlineContent(parent, text, formulas) {
  for (const [i,part] of text.split(/(`[^`\n]+`)/g).entries()) {
    if (i%2) parent.append(element('code','',part.slice(1,-1)));
    else for (const [j,chunk] of part.split(/(\*\*[^*\n]+\*\*)/g).entries()) {
      if (!chunk) continue;
      const dest=j%2?element('strong'):parent;
      if (j%2) parent.append(dest);
      const value=j%2?chunk.slice(2,-2):chunk;
      for(const part of value.split(/(\ue000\d+\ue001)/)) {
        const math=part.startsWith('\ue000') && formulas[part.slice(1,-1)];
        if(!math) { if(part)dest.append(part); continue; }
        const slot=element('span','research-math'+(math.display?' math-display':''),math.raw);
        slot.dataset.tex=math.raw;
        if (math.display) slot.tabIndex=0;
        dest.append(slot);
      }
    }
  }
}

// Split only unescaped separators outside inline code.
function cells(line) {
  if (!line?.includes('|')) return [];
  const row=[''];
  for (const token of line.trim().match(/`[^`\n]*`|\\.|[^`|\\]+|./g)||[]) {
    if (token==='|') row.push('');
    else row[row.length-1]+=token==='\\|'?'|':token;
  }
  if (row.length<2) return [];
  if (!row[0]) row.shift();
  if (!row.at(-1)) row.pop();
  return row.map(s=>s.trim());
}
function prose(text, streaming) {
  const answer=element('div','research-answer');
  const masked=maskMath(text);
  const inline=(node,value)=>inlineContent(node,value,masked.formulas);
  const lines=masked.text.replace(/\r\n?/g,'\n').split('\n');
  let paragraph, list;
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    if (!line.trim()) { paragraph=list=null; continue; }
    if (/^ {0,3}```/.test(line)) {
      const start=++i;
      while(i<lines.length && !/^ {0,3}```\s*$/.test(lines[i])) i++;
      const pre=element('pre');
      pre.dataset.language=line.trim().slice(3).trim().split(/\s+/)[0].slice(0,32);
      pre.append(element('code','',lines.slice(start,i).join('\n')));
      answer.append(pre);
      paragraph=list=null;
      continue;
    }
    const header=cells(line);
    const rule=header.length ? cells(lines[i+1]) : [];
    if (rule.length && rule.length===header.length && rule.every(s=>/^:?-+:?$/.test(s))) {
      const wrap=element('div','research-table');
      wrap.tabIndex=0;
      const table=element('table');
      table.setAttribute('aria-label',header.join(' · ').replace(/\ue000(\d+)\ue001/g,
        (part,id)=>masked.formulas[id]?.raw??part));
      const addRow=(group,values,tag)=>{
        const tr=group.insertRow();
        for (const [col,value] of values.entries()) {
          const cell=element(tag);
          if (tag==='th') cell.scope='col';
          if (rule[col].endsWith(':')) cell.style.textAlign=rule[col].startsWith(':')?'center':'right';
          inline(cell,value);
          tr.append(cell);
        }
      };
      addRow(table.createTHead(),header,'th');
      const body=table.createTBody();
      i++;
      while(i+1<lines.length) {
        // Do not briefly paint a half-written row as a paragraph of pipes.
        if (streaming && i+1===lines.length-1 && lines[i+1].includes('|')) { i++; break; }
        const row=cells(lines[i+1]);
        if (row.length!==header.length) break;
        i++;
        addRow(body,row,'td');
      }
      wrap.append(table);
      answer.append(wrap);
      paragraph=list=null;
      continue;
    }
    const heading=/^#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      const title=element('h4');
      inline(title,heading[1]);
      answer.append(title);
      paragraph=list=null;
      continue;
    }
    const item=/^\s*(?:[-*+]|(\d{1,6})[.)])\s+(.+)$/.exec(line);
    if (item) {
      const tag=item[1]?'ol':'ul';
      if (list?.localName!==tag) {
        list=element(tag);
        if (item[1]) list.start=Number(item[1]);
        answer.append(list);
      }
      const li=element('li');
      inline(li,item[2]);
      list.append(li);
      paragraph=null;
      continue;
    }
    list=null;
    if (!paragraph) { paragraph=element('p'); answer.append(paragraph); }
    else paragraph.append('\n');
    inline(paragraph,line);
  }
  return answer;
}

// Keep already rendered paragraphs and the answer itself in place, including
// when the last frame is followed immediately by the final metadata.
function renderAnswer(target, text, streaming=false) {
  const next=prose(text,streaming);
  prepareMath(target,next);
  let i=0;
  while (target.children[i]?.isEqualNode(next.children[i] || null)) i++;
  // Keep the scroll container stable while new table rows stream in.
  const current=target.children[i], incoming=next.children[i];
  if (current?.matches('.research-table') && incoming?.matches('.research-table')) {
    const table=current.firstElementChild, fresh=incoming.firstElementChild;
    if (table.tHead.isEqualNode(fresh.tHead)) {
      const body=table.tBodies[0], updated=fresh.tBodies[0];
      let row=0;
      while (body.rows[row]?.isEqualNode(updated.rows[row]||null)) row++;
      while (body.rows.length>row) body.lastChild.remove();
      body.append(...Array.from(updated.rows).slice(row));
    } else current.replaceChildren(...incoming.childNodes);
    i++;
  }
  while (target.children.length>i) target.lastChild.remove();
  if (next.children.length>i) target.append(...Array.from(next.children).slice(i));
}

// Keep the source Markdown in conversation history, but copy readable text.
// Tab-separated table cells also paste into separate spreadsheet columns.
function readableCopy(target) {
  // The rendered MathML and HTML both contain a representation of the same
  // expression. Export its original delimiters and LaTeX exactly once.
  if(target.querySelector('.research-math')) {
    target=target.cloneNode(true);
    for(const math of target.querySelectorAll('.research-math'))math.replaceWith(math.dataset.tex);
  }
  return Array.from(target.children,block=>{
    if (block.matches('.research-table')) {
      return Array.from(block.querySelectorAll('tr'), row=>
        Array.from(row.cells,cell=>cell.textContent.replace(/\t/g,' ')).join('\t')).join('\n');
    }
    if (block.matches('ol,ul')) return Array.from(block.children,(item,i)=>
      (block.localName==='ol'?(block.start+i)+'. ':'• ')+item.textContent).join('\n');
    return block.textContent;
  }).join('\n\n');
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
  let previousChat, returnY, lastView, unread=false;
  const t = (en, cn) => zh ? cn : en;

  // The composer hands a private draft to this form before creating a chat turn.
  const note = byId('note'), chat = byId('chat'), resume = byId('resume'), back = byId('back');
  const noteForm = byId('note-form'), noteSend = byId('note-send'), mailto = byId('mailto');
  const email = byId('email'), message = byId('message'), status = byId('note-status');
  const preview = endpoint === 'http://127.0.0.1:4197/ask';
  // The owner's loopback preview can group turns in one test chat. Keep
  // this handle in memory only, separate from notes and analytics.
  const localReview = preview && location.origin === 'http://127.0.0.1:4174';
  let localThread;
  const inbox = preview ? 'http://127.0.0.1:4197/contact' : desk.dataset.contact;
  let sending = false, noteState = '', retryId = '';

  function noteLabels() {
    back.textContent = t('Back to chat','返回对话');
    back.disabled = sending;
    resume.textContent = (email.value || message.value)
      ? t('Resume draft','继续编辑留言') : t('Reopen note form','重新打开留言框');
    byId('note-title').textContent = t('Leave Shiye a note','给雷诗叶留言');
    if (mailto) {
      mailto.hidden = !!inbox && !['error','limit','forbidden','paused'].includes(noteState);
      mailto.textContent = t('Email Shiye ↗','直接发邮件 ↗');
    }
    byId('email-label').textContent = t('Your email','你的邮箱');
    byId('message-label').textContent = t('Message','留言内容');
    message.placeholder = t('Write your note here…', '想对雷诗叶说些什么…');
    noteSend.textContent = sending ? t('Saving…','保存中…') : preview ? t('Save locally','保存到本机') : t('Send note','提交留言');
    const saved = noteState==='saved';
    noteForm.hidden = saved || !inbox;
    email.readOnly = message.readOnly = noteSend.disabled = sending;
    status.textContent = !inbox ? t('Use the email link to contact Shiye directly.', '请通过邮件直接联系雷诗叶。')
      : saved ? (preview ? t('Saved locally.', '已保存到本机。')
        : t('Note sent. Thank you.', '留言已提交，谢谢。'))
      : noteState==='invalid' ? t('Check your email and enter a message.', '请检查邮箱地址并填写留言。')
      : noteState==='forbidden' ? t('Notes are unavailable from this page. You can email Shiye directly.', '当前页面无法提交留言，可以直接发邮件。')
      : noteState==='blocked' ? t('Please remove sensitive details and revise your note.', '请去掉敏感信息，调整留言后再试。')
      : noteState==='paused' ? t('Notes are temporarily unavailable. Your draft is saved here for retry.', '留言服务暂不可用，草稿已保留，可以稍后重试。')
      : noteState==='limit' ? t('Please try again later or use email instead.', '请稍后再试，或直接发邮件。')
      : noteState==='error' ? t('Couldn’t confirm receipt. Your draft is here for retry.', '暂时无法确认是否收到，草稿已保留，可以重试。')
      : noteState==='existing' ? t('Your earlier draft is here. Your new text is still in the chat box.', '这里保留了之前的草稿，新内容仍在聊天输入框中。') : '';
  }
  function showNote(show, draft='',keepInput=false) {
    if (sending || active || (show && compose.inMode && !keepInput)) return;
    if (show && noteState==='saved') noteState='';
    if (!show) lastView='form';
    if (draft && inbox) {
      const fields = messageDraft(draft);
      if ((email.value && fields.email && fields.email!==email.value) ||
          (message.value && fields.message && fields.message!==message.value)) {
        noteState='existing';
      } else {
        if ((fields.email && !email.value) || (fields.message && !message.value)) retryId='';
        email.value ||= fields.email;
        message.value ||= fields.message;
        if(keepInput)compose.restoreEdit();
        else input.value = '';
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


  const contentSizing = CSS.supports('field-sizing', 'content');
  function resize() {
    if (!note.hidden) return;
    // Avoid collapsing a live selection on every IME update.
    if (!contentSizing) {
      input.style.height = 'auto';
      input.style.height = input.scrollHeight + 'px';
    }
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
  // Safari can pan the visual viewport separately from scrolling the page,
  // before or after the keyboard changes the available height.
  const viewport = window.visualViewport;
  const sheet = desk.querySelector('.research-sheet');
  let frame, following = false;
  const focusView=setupFocus({desk,scroll,resize,checkLatest});
  function fitViewport() {
    if (!opened || !viewport || frame) return;
    frame = requestAnimationFrame(syncViewport);
  }
  function syncViewport() {
    frame = null;
    if (focusView.active) return;
    if (!opened || viewport.scale !== 1 || viewport.height < 1) return;
    if (!touch.matches) {
      desk.style.removeProperty('--visible-height');
      desk.style.removeProperty('--composer-height');
      desk.style.removeProperty('--keyboard-pan');
      return;
    }
    const {height, offsetTop} = viewport;
    const atEnd = !scroll.hidden && note.hidden && nearEnd();
    const composer = form.offsetHeight + byId("compose-status").offsetHeight;
    // At document scrollY=0 there is no more room to scroll back up.
    // Keep the inline panel below any remaining visual-only keyboard pan.
    const pan = Math.max(0, offsetTop - (desk.getBoundingClientRect().top + window.scrollY));
    desk.style.setProperty('--keyboard-pan',pan+'px');
    desk.style.setProperty('--visible-height',height+'px');
    if (composer) desk.style.setProperty('--composer-height',composer+'px');
    if (atEnd && !nearEnd()) scroll.scrollTop = scroll.scrollHeight;

    const field = document.activeElement;
    if (!following || ![input,email,message].includes(field)) return;
    const box = (field===input ? form : field).getBoundingClientRect();
    const top = offsetTop + 8, bottom = offsetTop + height - 12;
    if (box.top >= top-1 && box.bottom <= bottom+1) return;
    // Recover from a native overscroll as well as a covered composer.
    const panel = sheet.getBoundingClientRect();
    const target = panel.height <= bottom-top ? panel : box;
    const shift = target.top < top ? target.top-top : target.bottom-bottom;
    if (Math.abs(shift) > 1 && target.height <= bottom-top)
      window.scrollTo({top:Math.max(0, Math.round(window.scrollY + shift)), behavior:'instant'});
  }
  function followField(event) {
    if (!touch.matches || ![input,email,message].includes(event.target)) return;
    following = true;
    fitViewport();
  }
  function releaseField() { following = false; }
  scroll.addEventListener('scroll',checkLatest,{passive:true});
  if (window.ResizeObserver) {
    new ResizeObserver(checkLatest).observe(scroll);
    new ResizeObserver(fitViewport).observe(form);
  }
  viewport?.addEventListener('resize',fitViewport);
  viewport?.addEventListener('scroll',fitViewport);
  desk.addEventListener('focusin',followField);
  desk.addEventListener('input',followField);
  desk.addEventListener('focusout',releaseField);
  // Yield to intentional scrolling. Resume only on focus or typing.
  window.addEventListener('touchmove',releaseField,{passive:true});
  window.addEventListener('wheel',releaseField,{passive:true});
  window.addEventListener('scroll',()=>{ if (following) fitViewport(); },{passive:true});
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
    desk.toggleAttribute('data-busy',!!active);
    desk.toggleAttribute('data-composing',compose.inMode);
    launchState();
    resume.hidden = !note.hidden || !(email.value || message.value || lastView==='form') || !!active || compose.inMode;
    for (const btn of thread.querySelectorAll('.research-open-note')) btn.disabled=!!active || sending || compose.inMode;
    const privateNote = input.value.length<=questionLimit*2 && isMessage(input.value);
    send.toggleAttribute('data-stop', !!active);
    titled(send, active ? t('Stop answer','停止回答') : privateNote ? t('Review your note','核对留言草稿') : t('Send question','发送问题'));
    const contextStatus=byId('context-status');
    contextStatus.hidden=!compacted;
    if (compacted) {
      const hint=t('Earlier turns have been shortened.', '较早的对话内容已精简。');
      if (contextStatus.textContent!==hint) contextStatus.textContent=hint;
    }
    reset.hidden = !note.hidden || !thread.childElementCount;
    undo.hidden = !note.hidden || !previousChat || !!(input.value && (previousChat.editState || previousChat.draft));
    const placeholder = thread.childElementCount ? t('Ask a follow-up…','继续提问…')
      : t('Ask anything…','想了解什么？');
    if (input.placeholder !== placeholder) input.placeholder=placeholder;
    compose.update(privateNote);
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

  // A capability can reveal only the page's published address. No text
  // returned by the model or submitted by a visitor can become a recipient.
  function contactPanel(kind, localize) {
    const panel=element('div','research-contact');
    const href=mailto?.getAttribute('href')||'';
    const address=href.startsWith('mailto:') ? href.slice(7) : '';
    if (kind==='contact' && address && contactEmail(address)===address) {
      const group=element('div','research-mail');
      const link=element('a','',address);
      link.href=href;
      titled(link,localize('Email ','写邮件给 ')+address);
      group.append(link,copyControl(address,link,localize('Copy email','复制邮箱'),localize));
      panel.append(group);
    }
    const open=button(localize('Leave a note','给雷诗叶留言'),()=>showNote(true),'research-open-note');
    open.setAttribute('aria-controls',note.id);
    panel.append(open);
    return panel;
  }

  // Only verified destinations become links. Never turn
  // model output, search events or conversation history into clickable URLs.
  function replyLink(ref) {
    if (!ref || typeof ref.url!=='string' || ref.url.length>2048 || /[\s\\\p{Cc}\p{Cf}]/u.test(ref.url) ||
        typeof ref.title!=='string' || !ref.title.trim() || ref.title.length>512) return null;
    const {url}=ref;
    let target;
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
    const clean=s=>typeof s==='string'?s.replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim():'';
    const title=clean(ref.title);
    if (!title) return null;
    const label=clean(ref.label).slice(0,160);
    const resource=/^(PDF|Code|Poster)\b/i.exec(label)?.[1];
    const name=(clean(ref.short) || title.replace(/^Shiye Lei · /,'')) + (resource?' · '+resource:'');
    const link=target ? button(name,()=>locate(target)) : external(name,url);
    link.title=[title,label].filter(Boolean).join(' · ');
    return link;
  }

  function locate(target) {
    dismiss(() => {
      if (target.matches('details')) target.open=true;
      const link = target.querySelector('summary, .publication-title a') || target;
      if (!link.matches('a, [tabindex]')) link.tabIndex = -1;
      link.focus({preventScroll:true});
      target.scrollIntoView({block:'center', behavior:reduced.matches ? 'instant' : 'smooth'});
      if (!reduced.matches) target.animate?.([{backgroundColor:'var(--venue-surface)'}, {backgroundColor:'transparent'}], {duration:1350});
    });
  }

  function copyControl(plain,target,copyLabel,localize) {
    let copyTimer;
    const copy = button(copyLabel, async () => {
      try {
        await navigator.clipboard.writeText(plain);
        copy.textContent = localize('Copied','已复制');
        copy.setAttribute('data-copied','');
      } catch {
        const selection = window.getSelection();
        selection?.selectAllChildren(target);
        copy.textContent = localize('Selected','已选中');
      }
      titled(copy,copy.textContent);
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copy.removeAttribute('data-copied');
        copy.textContent = copyLabel;
        titled(copy,copyLabel);
      }, 1800);
    }, 'research-copy');
    copy.setAttribute('aria-live','polite');
    titled(copy,copyLabel);
    return copy;
  }

  function finish(node, reply, chinese, label) {
    const localize = (en, cn) => chinese ? cn : en;
    const answer=answerText(reply.text,chinese);
    const target=node.querySelector('.research-answer');
    renderAnswer(target,answer);
    node.querySelector('.research-progress')?.remove();
    if (reply.links?.length) {
      const links=element('div','research-links');
      const seen=new Set();
      for (const item of reply.links.slice(0,32)) {
        if (seen.has(item?.url)) continue;
        const link=replyLink(item);
        if (link) { links.append(link); seen.add(item.url); }
      }
      if (seen.size) node.append(links);
    }
    const plain=outsideNotation(answer,part=>part.replaceAll('**',''));
    const actions = element('div','research-answer-tools');
    if (!reply.contact) {
      const copy=copyControl(readableCopy(target),target,localize('Copy','复制'),localize);
      copy.classList.add('turn-icon');
      actions.append(copy);
    }
    if (label) actions.append(element('span','',label));
    if (reply.contact) node.append(contactPanel(reply.contact,localize));
    if (actions.childElementCount) node.append(actions);
    node.removeAttribute('aria-busy');
    const ids=reply.paperFocus || [];
    enhanceReading(target,localize,ids);
    return {answer:plain,papers:[...new Set(ids.filter(id=>papers.has(id)))].slice(0,3)};
  }

  const compose=composer({input,form,send,t,isMessage,showNote,ask,stop:abort,
    busy:()=>active,refresh:()=>{ controls(); resize(); }});
  const turns=turnHistory({thread,scroll,completed,
    canChange:()=>!active&&!compose.inMode&&note.hidden,
    edit:branch=>compose.edit(branch),
    regenerate:({q,priorView},again)=>ask(q.firstChild.data,true,{node:q.nextElementSibling,questionNode:q,priorView,again}),
    changed:()=>{
      const current=turns.last();
      lastView=current?.view;
      compacted=!!current?.compacted;
      if(current)zh=current.chinese;
      turns.syncLatest();
      renderPrompt();
      checkLatest();
    }});
  const loc=chinese=>(en,cn)=>chinese?cn:en;

  // Animate a small number of stable blocks. Never replay the beginning
  // of a paragraph on each token or add artificial delays to the stream.
  function reveal(job){
    const group=job.node.querySelector('.research-answer');
    if(!group||reduced.matches||!opened||!group.isConnected)return;
    const from=job.shown||0;
    const blocks=Array.from(group.children).slice(from,from+7);
    job.shown=group.childElementCount;
    blocks.forEach((block,i)=>block.animate?.(
      [{opacity:.32,transform:'translateY(3px)'},{opacity:1,transform:'none'}],
      {duration:195,delay:i*22,fill:'backwards',easing:'cubic-bezier(.22,.72,.24,1)'}));
  }
  function easePanel(before){
    if(!opened||focusView.active||reduced.matches||!before||scroll.hidden||
        (touch.matches && document.activeElement===input))return;
    const end=scroll.offsetHeight;
    if(Math.abs(before-end)<12||scroll.scrollTop>1||!end)return;
    panelMotion?.cancel();
    panelMotion=scroll.animate?.([{height:before+'px'},{height:end+'px'}],
      {duration:210,easing:'cubic-bezier(.22,.72,.24,1)'});
  }
  let panelMotion;
  function keepOriginal(replace,reason) {
    const {node,again}=replace;
    node.removeAttribute('data-revising');
    if(again){
      again.disabled=false;
      again.removeAttribute('data-working');
      titled(again,t('Regenerate','重新生成'));
    }
    if (reason) {
      const alert=element('p','research-alert',reason);
      alert.setAttribute('role','status');
      node.append(alert);
    }
  }

  function remember(job,reply,stopped=false,keepQuestion=false){
    const {node,questionNode,question,chinese}=job;
    const localize=loc(chinese);
    const output=reply ? finish(node,reply,chinese,stopped?localize('Stopped','已停止'):'') : {answer:'',papers:[]};
    const view=reply?.contact || (node.querySelector('.research-links')?'links':undefined);
    const entry=(reply || keepQuestion) && !contactEmail(output.answer) ? {question,...output} : undefined;
    turns.save(questionNode,{node,entry,question,contact:reply?.contact,chinese,localize,view,compacted,stopped});
    turns.syncLatest();
    lastView=view;
    reveal(job);
  }
  function interrupt(job,reason,allowRetry){
    const {node,questionNode,question,chinese,partial}=job;
    const answered=!!partial?.trim();
    if(!answered){
      node.replaceChildren();
      node.removeAttribute('aria-busy');
    }
    // A deliberate stop before the first token still has a question. Keep it
    // for a manual follow-up, but never replay a server-rejected request.
    remember(job,answered?{text:partial.trim()}:null,true,!reason);
    const row=element('div','research-interrupted');
    const l=loc(chinese);
    if(reason||!answered)row.append(element('span','',reason||l('Stopped','已停止')));
    if(allowRetry){
      // Only the last interrupted turn may be retried in place. If the
      // visitor continues instead, the partial answer is in the history.
      const usable=()=>!active&&!compose.inMode&&note.hidden&&node===thread.lastElementChild;
      if(answered&&completed.has(questionNode)){
        row.append(button(l('Continue','继续回答'),()=>{
          if(usable())ask(l('Continue from where you left off.','从刚才停下的地方继续。'),true);
        },'research-continue'));
      }
      row.append(button(!answered&&!reason?l('Resume','继续回答'):l('Retry','重试'),()=>{
        if(!usable())return;
        if(node.querySelector('.research-versions')){
          ask(question,true,{node,questionNode,priorView:job.priorView});
          return;
        }
        lastView=job.priorView;
        node.remove();
        questionNode.remove();
        ask(question,true);
      },'research-retry'));
    }
    if(reason)row.classList.add('research-alert');
    row.setAttribute('role','status');
    node.append(row);
  }
  function abort() {
    if (!active) return;
    const job=active;
    const stay=nearEnd();
    job.controller.abort();
    clearTimeout(job.captionTimer);
    if(job.frame)cancelAnimationFrame(job.frame);
    if(job.replace)keepOriginal(job.replace);
    else interrupt(job,'',true);
    active=null;
    compose.cancelQueue();
    controls();
    if(stay)scroll.scrollTop=scroll.scrollHeight;
    checkLatest();
  }
  async function ask(raw, retry=false, replace=null) {
    const question = raw.trim();
    if(active||!question||!note.hidden||Array.from(question).length>questionLimit)return;
    const english = /(?:用|换成|改成)英(?:文|语)|\bin english\b/i.test(question);
    const chinese = !english && (/[\u3400-\u9fff]/.test(question) || /\bin chinese\b/i.test(question) || (zh && !/[a-z]/i.test(question)));
    if (zh !== chinese) { zh=chinese; renderPrompt(); }
    if (isMessage(question)) {
      if (replace) return;
      showNote(true,question);
      return;
    }
    previousChat=null;
    const memory=conversationHistory(turns.before(replace?.questionNode),question);
    const priorView=replace?replace.priorView:lastView;
    const request={question,scope:'',history:memory.history,lang:chinese?'zh':'en',lastView:priorView};
    if(localReview && globalThis.crypto?.randomUUID){
      localThread??=crypto.randomUUID();
      request.localThread=localThread;
    }
    const questionNode=replace?.questionNode||turns.create(question,priorView,loc(chinese));
    const node=element('article','research-response');
    node.setAttribute('aria-busy','true');
    const before=scroll.offsetHeight;
    scroll.hidden=false;
    if(replace) {
      replace.node.toggleAttribute('data-revising',true);
      replace.node.querySelector('.research-alert:not(.research-interrupted)')?.remove();
      if(replace.again){
        replace.again.disabled=true;
        replace.again.setAttribute('data-working','');
        titled(replace.again,t('Regenerating…','正在重新生成…'));
      }
    }else{
      compacted=memory.compacted;
      thread.querySelector('.research-regenerate')?.remove();
      thread.append(questionNode,node);
    }
    if(!retry)input.value='';
    const job={node,controller:new AbortController(),chinese,replace,questionNode,question,priorView};
    active=job;
    controls();
    resize();
    if(touch.matches)input.blur();
    else input.focus({preventScroll:true});
    const pin=()=>{
      const start=Math.max(0,questionNode.offsetTop-14);
      scroll.scrollTop=scroll.scrollTop>start+2?scroll.scrollHeight:start;
      checkLatest();
    };
    const thinking=chinese?'正在回答':'Thinking';
    const status=element('p','research-progress',thinking);
    status.setAttribute('role','status');
    const draft=element('div','research-answer');
    draft.lang=chinese?'zh-CN':'en';
    node.append(draft,status);
    if(!replace){pin();easePanel(before);}

    // Only a tool event can show web activity. Never render a search query,
    // visited URL or arbitrary status string in the progress indicator.
    const activity = phase => {
      if (replace || active!==job || job.partial?.trim()) return;
      let caption;
      switch (phase) {
        case 'reconnecting': caption=chinese?'正在重新连接':'Reconnecting'; break;
        case 'researching': caption=chinese?'正在查阅资料':'Looking that up'; break;
        case 'searching': caption=chinese?'正在搜索网页':'Searching the web'; break;
        case 'reading': caption=chinese?'正在阅读网页':'Reading the page'; break;
        case 'answering': caption=thinking; break;
        case 'unavailable': caption=chinese?'暂时无法联网':'Web unavailable'; break;
        default: return;
      }
      // Skip passing tool states without delaying the first answer frame.
      clearTimeout(job.captionTimer);
      if (status.textContent===caption) return;
      job.captionTimer=setTimeout(()=>{
        if (active!==job || job.partial?.trim()) return;
        const atEnd=nearEnd();
        if (phase==='researching' || phase==='searching' || phase==='reading') status.dataset.activity=phase;
        else delete status.dataset.activity;
        status.textContent=caption;
        if (atEnd) pin();
      },180);
    };
    const paint = () => {
      job.frame = null;
      if (active !== job) return;
      const atEnd = nearEnd();
      renderAnswer(draft,answerText(job.partial,chinese,true),true);
      status.hidden=draft.childElementCount>0;
      reveal(job);
      if (atEnd) pin();
      else checkLatest();
    };
    const timeout=setTimeout(()=>job.controller.abort(),120000);
    let reply, failure;
    try {
      reply = await streamReply(endpoint, request, job.controller.signal, text => {
        if (replace || active !== job) return;
        clearTimeout(job.captionTimer);
        job.partial = text;
        job.frame ??= requestAnimationFrame(paint);
      }, activity);
    } catch (err) {
      failure = err.message;
    } finally {
      clearTimeout(timeout);
      clearTimeout(job.captionTimer);
      if (job.frame) cancelAnimationFrame(job.frame);
    }
    if (active !== job) return;
    const stay=nearEnd();
    const height=scroll.offsetHeight;
    active=null;
    unread=!opened;
    if(reply){
      if(replace){
        keepOriginal(replace);
        compacted=memory.compacted;
      }
      remember(job,reply);
      if(replace?.editing)compose.restoreEdit();
    }else if(replace){
      keepOriginal(replace,failure==='429'?t('Limit reached. Please try again later.', '已达限额，请稍后再试。')
        : t('Couldn’t update. Original reply kept.', '暂时无法更新，已保留原回答。'));
    }else{
      const reason=failure==='403' ? t('Chat is unavailable from this page.', '当前页面无法使用在线对话。')
        : failure==='use_contact' ? t('Use the separate form for a private note.', '请在独立表单中填写留言。')
        : failure==='422' ? t('Please rephrase and leave out sensitive details.', '请换个问法，并去掉敏感信息。')
        : failure==='409' ? t('The first request was received, but the connection was lost.', '问题已送达，但连接已断开。')
        : failure==='network' ? t('Connection lost. Try again when online.', '连接中断，请在网络恢复后重试。')
        : failure==='429' ? t('Limit reached. Please try again later.', '已达限额，请稍后再试。')
        : job.partial?.trim() ? t('Reply interrupted.', '回答中断。')
        : t('Chat temporarily unavailable.', '对话暂时不可用。');
      interrupt(job,reason,!['403','422','use_contact','429'].includes(failure));
      if(failure==='use_contact')node.append(contactPanel('note',t));
    }
    controls();
    if(stay || (reply && replace?.editing))pin();
    else checkLatest();
    easePanel(height);
    compose.afterReply(!!reply && opened && !reply.contact);
  }

  function openDesk(trigger, fromShortcut=false) {
    if (opened || document.querySelector('dialog[open]')) return;
    warmChat(endpoint,true);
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
    focusView.exit({restoreFocus:false});
    opened=false;
    compose.cancelQueue();
    releaseField();
    desk.style.removeProperty('--keyboard-pan');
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
  reset.addEventListener('click', () => {
    if (reset.hidden) return;
    abort();
    const editState=compose.suspendEdit();
    // A single in-memory undo. Detached turns cannot enter a new request.
    previousChat = {editState,nodes:[...thread.children],draft:input.value,top:scroll.scrollTop,compacted,zh,lastView,localThread};
    localThread=undefined;
    lastView=undefined;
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
    lastView=saved.lastView;
    localThread=saved.localThread;
    compacted=saved.compacted;
    thread.replaceChildren(...saved.nodes);
    scroll.hidden=false;
    compose.resumeEdit(saved.editState);
    input.value ||= saved.draft;
    renderPrompt();
    resize();
    scroll.scrollTop=saved.top;
    checkLatest();
    (touch.matches ? reset : input).focus({preventScroll:true});
  });
  close.addEventListener('click', () => dismiss());
  for (const event of ['pointerenter','focus']) {
    launch.addEventListener(event,()=>warmChat(endpoint),{once:true});
  }
  launch.addEventListener('click',()=>opened ? dismiss() : openDesk(launch));
  launch.hidden=false;
  launchState();
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if(event.key==='Escape' && opened && (focusView.active || desk.contains(event.target) || event.target===launch)) {
      event.preventDefault();
      if (!note.hidden) showNote(false);
      else if (compose.inMode && (!active || compose.waiting)) compose.cancelMode();
      else if (focusView.active) focusView.exit();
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
