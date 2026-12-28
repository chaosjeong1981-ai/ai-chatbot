(() => {
  'use strict';

  // Direct-connect PWA: the browser calls the model gateway (Anthropic-compatible
  // /v1/messages) directly. No local server or proxy is needed.
  // Connection settings (base URL, token, model) live only in this device's localStorage.

  const STORAGE_KEY = 'mobile-chat-v1';
  const CONFIG_KEY = 'mobile-chat-config-v1';
  const DEFAULT_CONFIG = {
    baseUrl: 'https://inference.coralbricks.ai',
    token: '',
    model: 'deepseek-v4.1-flash-value',
  };
  const SYSTEM_PROMPT =
    '당신은 친절하고 유능한 AI 어시스턴트입니다. 사용자가 사용하는 언어로 정확하고 간결하게 답하세요. 코드는 마크다운 코드 블록으로 감싸서 보여주세요.';
  const SUGGESTIONS = [
    '이 문장을 번역해줘.',
    '핵심만 세 줄로 요약해줘.',
  ];

  const $ = (id) => document.getElementById(id);
  const els = {
    messages: $('messages'),
    input: $('input'),
    attachBtn: $('attachBtn'),
    attachMenu: $('attachMenu'),
    filePickBtn: $('filePickBtn'),
    cameraPickBtn: $('cameraPickBtn'),
    conversationPickBtn: $('conversationPickBtn'),
    conversationOverlay: $('conversationOverlay'),
    conversationClose: $('conversationClose'),
    conversationSource: $('conversationSource'),
    conversationTarget: $('conversationTarget'),
    conversationSwap: $('conversationSwap'),
    conversationStatus: $('conversationStatus'),
    conversationSourceText: $('conversationSourceText'),
    conversationTargetText: $('conversationTargetText'),
    conversationToggle: $('conversationToggle'),
    fileInput: $('fileInput'),
    cameraInput: $('cameraInput'),
    cameraOverlay: $('cameraOverlay'),
    cameraVideo: $('cameraVideo'),
    cameraCanvas: $('cameraCanvas'),
    cameraStatus: $('cameraStatus'),
    cameraTranslation: $('cameraTranslation'),
    cameraClose: $('cameraClose'),
    cameraCapture: $('cameraCapture'),
    cameraToggle: $('cameraToggle'),
    attachmentPreview: $('attachmentPreview'),
    speechBtn: $('speechBtn'),
    sendBtn: $('sendBtn'),
    chatTitle: $('chatTitle'),
    modelName: $('modelName'),
    menuBtn: $('menuBtn'),
    newChatBtn: $('newChatBtn'),
    scrollBtn: $('scrollBtn'),
    errorBar: $('errorBar'),
    errorText: $('errorText'),
    errorClose: $('errorClose'),
    drawer: $('drawer'),
    drawerOverlay: $('drawerOverlay'),
    drawerClose: $('drawerClose'),
    drawerNew: $('drawerNew'),
    drawerSettings: $('drawerSettings'),
    convList: $('convList'),
    settingsOverlay: $('settingsOverlay'),
    settingsError: $('settingsError'),
    cfgBaseUrl: $('cfgBaseUrl'),
    cfgToken: $('cfgToken'),
    cfgModel: $('cfgModel'),
    toggleToken: $('toggleToken'),
    settingsCancel: $('settingsCancel'),
    settingsSave: $('settingsSave'),
  };

  const state = {
    convs: [],
    currentId: null,
    streaming: false,
    controller: null,
    config: Object.assign({}, DEFAULT_CONFIG),
    stick: true,
    recognition: null,
    speechBaseText: '',
    speechResultParts: [],
    attachments: [],
    cameraStream: null,
    cameraInterval: null,
    conversationRecognition: null,
    conversationShouldListen: false,
    conversationBusy: false,
  };
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  // ---------- utils ----------

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function relTime(ts) {
    const diff = Date.now() - ts;
    const min = Math.floor(diff / 60000);
    if (min < 1) return '방금';
    if (min < 60) return min + '분 전';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + '시간 전';
    const day = Math.floor(hr / 24);
    if (day < 7) return day + '일 전';
    const d = new Date(ts);
    return d.getMonth() + 1 + '/' + d.getDate();
  }

  // ---------- storage ----------

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && typeof data === 'object') {
        state.config = {
          baseUrl: typeof data.baseUrl === 'string' && data.baseUrl ? data.baseUrl : DEFAULT_CONFIG.baseUrl,
          token: typeof data.token === 'string' ? data.token : '',
          model: typeof data.model === 'string' && data.model ? data.model : DEFAULT_CONFIG.model,
        };
      }
    } catch (e) {
      // ignore corrupt config
    }
  }

  function saveConfig() {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(state.config));
    } catch (e) {
      // ignore storage errors
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.convs)) state.convs = data.convs;
      state.currentId = (data && data.currentId) || null;
    } catch (e) {
      // ignore corrupt storage
    }
  }

  function save() {
    try {
      const convs = state.convs.map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messages: c.messages.map((m) => ({
          role: m.role,
          content: m.content,
          requestPrompt: m.requestPrompt,
          attachments: Array.isArray(m.attachments) ? m.attachments : undefined,
        })),
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ convs, currentId: state.currentId }));
    } catch (e) {
      // storage full or unavailable
    }
  }

  function currentConv() {
    if (!state.currentId) return null;
    return state.convs.find((c) => c.id === state.currentId) || null;
  }

  // ---------- settings modal ----------

  function openSettings() {
    els.cfgBaseUrl.value = state.config.baseUrl || DEFAULT_CONFIG.baseUrl;
    els.cfgToken.value = state.config.token || '';
    els.cfgModel.value = state.config.model || DEFAULT_CONFIG.model;
    els.cfgToken.type = 'password';
    els.toggleToken.textContent = '보기';
    els.settingsError.hidden = true;
    els.settingsOverlay.hidden = false;
  }

  function closeSettings() {
    els.settingsOverlay.hidden = true;
  }

  function showSettingsError(msg) {
    els.settingsError.textContent = msg;
    els.settingsError.hidden = false;
  }

  function saveSettingsFromForm() {
    const baseUrl = els.cfgBaseUrl.value.trim().replace(/\/+$/, '') || DEFAULT_CONFIG.baseUrl;
    const token = els.cfgToken.value.trim();
    const model = els.cfgModel.value.trim() || DEFAULT_CONFIG.model;

    if (!/^https?:\/\/[^\s]+$/i.test(baseUrl)) {
      showSettingsError('Base URL은 https://로 시작하는 주소여야 합니다.');
      return;
    }
    if (!token) {
      showSettingsError('API 토큰을 입력해 주세요.');
      return;
    }
    state.config = { baseUrl, token, model };
    saveConfig();
    closeSettings();
    renderAll();
  }

  els.toggleToken.addEventListener('click', () => {
    const showing = els.cfgToken.type === 'text';
    els.cfgToken.type = showing ? 'password' : 'text';
    els.toggleToken.textContent = showing ? '보기' : '숨기기';
  });
  els.settingsCancel.addEventListener('click', closeSettings);
  els.settingsSave.addEventListener('click', saveSettingsFromForm);
  els.settingsOverlay.addEventListener('click', (e) => {
    if (e.target === els.settingsOverlay) closeSettings();
  });

  // ---------- markdown ----------

  function inline(s) {
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, c) => {
      codes.push(c);
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => '<code>' + codes[Number(i)] + '</code>');
    return s;
  }

  function renderText(text) {
    const lines = esc(text).split('\n');
    let html = '';
    let inList = null;
    let para = [];

    const flushPara = () => {
      if (para.length) {
        html += '<p>' + inline(para.join('<br>')) + '</p>';
        para = [];
      }
    };
    const closeList = () => {
      if (inList) {
        html += '</' + inList + '>';
        inList = null;
      }
    };

    for (const line of lines) {
      const h = line.match(/^(#{1,3})\s+(.*)$/);
      const ul = line.match(/^\s*[-*+]\s+(.*)$/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (h) {
        flushPara();
        closeList();
        const lvl = h[1].length + 2;
        html += '<h' + lvl + '>' + inline(h[2]) + '</h' + lvl + '>';
      } else if (ul) {
        flushPara();
        if (inList !== 'ul') {
          closeList();
          html += '<ul>';
          inList = 'ul';
        }
        html += '<li>' + inline(ul[1]) + '</li>';
      } else if (ol) {
        flushPara();
        if (inList !== 'ol') {
          closeList();
          html += '<ol>';
          inList = 'ol';
        }
        html += '<li>' + inline(ol[1]) + '</li>';
      } else if (line.trim() === '') {
        flushPara();
        closeList();
      } else {
        closeList();
        para.push(line);
      }
    }
    flushPara();
    closeList();
    return html;
  }

  function codeBlockHtml(lang, code) {
    return (
      '<div class="code-block">' +
      '<div class="code-head"><span>' + esc(lang || 'code') + '</span>' +
      '<button class="copy-btn" type="button">복사</button></div>' +
      '<pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>' +
      '</div>'
    );
  }

  function renderMarkdown(src) {
    const parts = [];
    const re = /```([^\n`]*)\n([\s\S]*?)(?:```|$)/g;
    let last = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) parts.push({ type: 'text', text: src.slice(last, m.index) });
      parts.push({ type: 'code', lang: (m[1] || '').trim(), code: m[2] });
      last = re.lastIndex;
      if (m[0].length === 0) re.lastIndex++;
    }
    if (last < src.length) parts.push({ type: 'text', text: src.slice(last) });
    return parts
      .map((p) => (p.type === 'code' ? codeBlockHtml(p.lang, p.code) : renderText(p.text)))
      .join('');
  }

  // ---------- rendering ----------

  function renderHeader() {
    const c = currentConv();
    els.chatTitle.textContent = c && c.title ? c.title : '새 대화';
    els.modelName.textContent = state.config.model || DEFAULT_CONFIG.model;
  }

  function assistantHtml(m, isLast) {
    let html = '';
    if (m.thinking) {
      html +=
        '<details class="thinking"><summary>생각 과정</summary>' +
        '<div class="thinking-text">' + esc(m.thinking) + '</div></details>';
    }
    if (m.content) html += renderMarkdown(m.content);
    else if (state.streaming && isLast) {
      html += '<div class="typing"><span></span><span></span><span></span></div>';
    }
    return html;
  }

  function renderMessages() {
    const conv = currentConv();
    els.messages.innerHTML = '';
    if (!conv || conv.messages.length === 0) {
      renderEmptyState();
      return;
    }
    const frag = document.createDocumentFragment();
    conv.messages.forEach((m, idx) => {
      const el = document.createElement('div');
      el.className = 'message ' + (m.role === 'user' ? 'user' : 'assistant');
      el.dataset.index = String(idx);
      if (m.role === 'user') {
        const b = document.createElement('div');
        b.className = 'bubble';
        if (Array.isArray(m.attachments) && m.attachments.length) {
          const attachments = document.createElement('div');
          attachments.className = 'message-attachments';
          m.attachments.forEach((attachment) => {
            if (attachment.kind === 'image' && attachment.data) {
              const img = document.createElement('img');
              img.src = 'data:' + attachment.mediaType + ';base64,' + attachment.data;
              img.alt = attachment.name || '첨부 이미지';
              attachments.appendChild(img);
            } else {
              const file = document.createElement('span');
              file.className = 'file-message';
              file.textContent = '📄 ' + (attachment.name || '첨부 파일');
              attachments.appendChild(file);
            }
          });
          b.appendChild(attachments);
        }
        if (m.content) {
          const text = document.createElement('div');
          text.textContent = m.content;
          b.appendChild(text);
        }
        el.appendChild(b);
      } else {
        const body = document.createElement('div');
        body.className = 'assistant-body';
        body.innerHTML = assistantHtml(m, idx === conv.messages.length - 1);
        el.appendChild(body);
      }
      frag.appendChild(el);
    });
    els.messages.appendChild(frag);
  }

  function renderEmptyState() {
    const wrap = document.createElement('div');
    wrap.className = 'empty-state';
    const h = document.createElement('h2');
    h.textContent = '무엇을 도와드릴까요?';
    wrap.appendChild(h);
    if (state.config.model) {
      const p = document.createElement('p');
      p.textContent = state.config.model;
      wrap.appendChild(p);
    }
    const chips = document.createElement('div');
    chips.className = 'chips';
    SUGGESTIONS.forEach((text) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = text;
      b.addEventListener('click', () => sendMessage(text));
      chips.appendChild(b);
    });
    wrap.appendChild(chips);
    els.messages.appendChild(wrap);
  }

  function renderConvList() {
    els.convList.innerHTML = '';
    if (!state.convs.length) {
      const d = document.createElement('div');
      d.className = 'conv-empty';
      d.textContent = '아직 대화가 없습니다.';
      els.convList.appendChild(d);
      return;
    }
    state.convs
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .forEach((c) => {
        const item = document.createElement('div');
        item.className = 'conv-item' + (c.id === state.currentId ? ' active' : '');
        const t = document.createElement('div');
        t.className = 'conv-title';
        t.textContent = c.title || '새 대화';
        const time = document.createElement('div');
        time.className = 'conv-time';
        time.textContent = relTime(c.updatedAt);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'conv-del';
        del.setAttribute('aria-label', '삭제');
        del.textContent = '🗑';
        item.appendChild(t);
        item.appendChild(time);
        item.appendChild(del);
        item.addEventListener('click', () => selectConv(c.id));
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteConv(c.id);
        });
        els.convList.appendChild(item);
      });
  }

  function renderAll() {
    renderHeader();
    renderMessages();
    renderConvList();
  }

  // ---------- scrolling ----------

  function scrollToBottom(force) {
    if (!force && !state.stick) return;
    els.messages.scrollTop = els.messages.scrollHeight;
    if (force) els.scrollBtn.hidden = true;
  }

  els.messages.addEventListener('scroll', () => {
    const m = els.messages;
    const nearBottom = m.scrollHeight - m.scrollTop - m.clientHeight < 80;
    state.stick = nearBottom;
    els.scrollBtn.hidden = nearBottom || m.scrollHeight <= m.clientHeight + 40;
  });
  els.scrollBtn.addEventListener('click', () => {
    state.stick = true;
    els.scrollBtn.hidden = true;
    els.messages.scrollTop = els.messages.scrollHeight;
  });

  // ---------- composer ----------

  function autoGrow() {
    els.input.style.height = 'auto';
    els.input.style.height = Math.min(els.input.scrollHeight, 140) + 'px';
  }

  function updateSendBtn() {
    if (state.streaming) {
      els.sendBtn.disabled = false;
      els.sendBtn.classList.add('stop');
      els.sendBtn.setAttribute('aria-label', '정지');
    } else {
      els.sendBtn.disabled = !els.input.value.trim() && state.attachments.length === 0;
      els.sendBtn.classList.remove('stop');
      els.sendBtn.setAttribute('aria-label', '전송');
    }
  }

  function toggleAttachMenu() {
    els.attachMenu.hidden = !els.attachMenu.hidden;
  }

  function closeAttachMenu() {
    els.attachMenu.hidden = true;
  }

  function renderAttachmentPreview() {
    els.attachmentPreview.innerHTML = '';
    els.attachmentPreview.hidden = state.attachments.length === 0;
    state.attachments.forEach((attachment, index) => {
      const item = document.createElement('div');
      item.className = 'attachment-item';
      if (attachment.kind === 'image' && attachment.data) {
        const img = document.createElement('img');
        img.src = 'data:' + attachment.mediaType + ';base64,' + attachment.data;
        img.alt = attachment.name;
        item.appendChild(img);
      } else {
        const icon = document.createElement('span');
        icon.textContent = '📄';
        item.appendChild(icon);
      }
      const name = document.createElement('span');
      name.className = 'attachment-name';
      name.textContent = attachment.name;
      item.appendChild(name);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'attachment-remove';
      remove.setAttribute('aria-label', '첨부 제거');
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        state.attachments.splice(index, 1);
        renderAttachmentPreview();
        updateSendBtn();
      });
      item.appendChild(remove);
      els.attachmentPreview.appendChild(item);
    });
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
      reader.readAsDataURL(file);
    });
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const maxSize = 1600;
        const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        const mediaType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        canvas.toBlob((blob) => {
          if (!blob) {
            reject(new Error('이미지를 변환하지 못했습니다.'));
            return;
          }
          resolve({ blob: blob, mediaType: mediaType });
        }, mediaType, 0.82);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('이미지를 열지 못했습니다.'));
      };
      img.src = url;
    });
  }

  async function addFiles(files) {
    closeAttachMenu();
    for (const file of Array.from(files || [])) {
      if (file.size > 8 * 1024 * 1024) {
        showError(file.name + '은(는) 8MB보다 커서 첨부할 수 없습니다.');
        continue;
      }
      try {
        if (file.type.startsWith('image/')) {
          const converted = await compressImageFile(file);
          const dataUrl = await fileToDataUrl(converted.blob);
          state.attachments.push({
            kind: 'image',
            name: file.name || '카메라 사진.jpg',
            mediaType: converted.mediaType,
            data: dataUrl.split(',')[1],
          });
        } else if (file.type === 'application/pdf') {
          const dataUrl = await fileToDataUrl(file);
          state.attachments.push({
            kind: 'document',
            name: file.name,
            mediaType: 'application/pdf',
            data: dataUrl.split(',')[1],
          });
        } else {
          const text = await file.text();
          state.attachments.push({
            kind: 'text',
            name: file.name,
            mediaType: file.type || 'text/plain',
            text: text.slice(0, 100000),
          });
        }
      } catch (err) {
        showError((err && err.message) || file.name + '을(를) 첨부하지 못했습니다.');
      }
    }
    renderAttachmentPreview();
    updateSendBtn();
  }

  async function openCameraTranslation() {
    closeAttachMenu();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showError('이 브라우저는 실시간 카메라를 지원하지 않습니다. HTTPS로 접속하거나 Chrome 또는 Edge를 사용해 주세요.');
      return;
    }
    els.cameraOverlay.hidden = false;
    els.cameraStatus.textContent = '카메라 권한을 확인하는 중…';
    try {
      state.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      els.cameraVideo.srcObject = state.cameraStream;
      await els.cameraVideo.play();
      els.cameraStatus.textContent = '카메라가 준비되었습니다.';
    } catch (err) {
      els.cameraStatus.textContent = '카메라를 사용할 수 없습니다.';
      showError((err && err.message) || '카메라 권한이 필요합니다.');
    }
  }

  function stopLiveCameraTranslation() {
    if (state.cameraInterval) {
      clearInterval(state.cameraInterval);
      state.cameraInterval = null;
    }
    els.cameraToggle.textContent = '실시간 번역 시작';
  }

  function closeCameraTranslation() {
    stopLiveCameraTranslation();
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((track) => track.stop());
      state.cameraStream = null;
    }
    els.cameraVideo.srcObject = null;
    els.cameraTranslation.hidden = true;
    els.cameraTranslation.textContent = '';
    els.cameraOverlay.hidden = true;
  }

  function captureCameraFrame(closeAfterCapture) {
    if (!state.cameraStream || els.cameraVideo.readyState < 2) {
      els.cameraStatus.textContent = '카메라 영상을 기다리는 중…';
      return;
    }
    if (state.streaming) {
      els.cameraStatus.textContent = '이전 번역이 끝나면 다음 프레임을 번역합니다.';
      return;
    }
    const video = els.cameraVideo;
    const canvas = els.cameraCanvas;
    const maxSize = 960;
    const scale = Math.min(1, maxSize / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        els.cameraStatus.textContent = '프레임을 캡처하지 못했습니다.';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result);
        state.attachments = [{
          kind: 'image',
          name: '카메라 번역.jpg',
          mediaType: 'image/jpeg',
          data: dataUrl.split(',')[1],
        }];
        if (closeAfterCapture) {
          closeCameraTranslation();
          sendMessage('', '카메라 화면에 보이는 텍스트를 한국어로 번역해 주세요. 원문과 번역문을 간결하게 함께 보여주세요. 텍스트가 없으면 텍스트가 없다고 답하세요.');
        } else {
          els.cameraTranslation.hidden = false;
          els.cameraTranslation.textContent = '번역 중…';
          els.cameraStatus.textContent = '프레임 번역 중…';
          sendMessage('', '카메라 화면에 보이는 텍스트를 한국어로 번역해 주세요. 원문과 번역문을 간결하게 함께 보여주세요. 텍스트가 없으면 텍스트가 없다고 답하세요.');
        }
      };
      reader.readAsDataURL(blob);
    }, 'image/jpeg', 0.78);
  }

  function toggleLiveCameraTranslation() {
    if (state.cameraInterval) {
      stopLiveCameraTranslation();
      els.cameraStatus.textContent = '실시간 번역이 일시정지되었습니다.';
      return;
    }
    els.cameraToggle.textContent = '실시간 번역 중지';
    els.cameraStatus.textContent = '실시간 번역 중…';
    captureCameraFrame();
    state.cameraInterval = setInterval(captureCameraFrame, 5000);
  }

  function updateSpeechBtn() {
    const listening = !!state.recognition;
    const label = !SpeechRecognition
      ? '이 브라우저는 음성 인식을 지원하지 않습니다'
      : listening
        ? '음성 입력 중지'
        : '음성 입력 시작';
    els.speechBtn.disabled = state.streaming;
    els.speechBtn.classList.toggle('listening', listening);
    els.speechBtn.setAttribute('aria-label', label);
    els.speechBtn.setAttribute('aria-pressed', String(listening));
    els.speechBtn.title = label;
  }

  function renderSpeechDraft(includeInterim) {
    const transcript = state.speechResultParts
      .filter((part) => includeInterim || part.isFinal)
      .map((part) => part.text)
      .join('');
    const base = state.speechBaseText;
    els.input.value = base && transcript
      ? base + (/\s$/.test(base) ? '' : ' ') + transcript
      : base + transcript;
    autoGrow();
    updateSendBtn();
  }

  function finishSpeechRecognition(recognition, includeInterim, preserveInput) {
    if (state.recognition !== recognition) return;
    if (!preserveInput) renderSpeechDraft(includeInterim);
    state.recognition = null;
    state.speechBaseText = '';
    state.speechResultParts = [];
    updateSpeechBtn();
  }

  function speechErrorMessage(code) {
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      return '마이크 권한이 필요합니다. 브라우저 설정에서 마이크 접근을 허용해 주세요.';
    }
    if (code === 'audio-capture') return '사용할 수 있는 마이크를 찾지 못했습니다.';
    if (code === 'network') return '음성 인식 네트워크 연결에 실패했습니다.';
    if (code === 'no-speech') return '음성이 감지되지 않았습니다. 다시 시도해 주세요.';
    return '음성 인식 중 오류가 발생했습니다.';
  }

  function startSpeechRecognition() {
    if (!SpeechRecognition) {
      showError('이 브라우저는 음성 인식을 지원하지 않습니다. Chrome 또는 Edge를 사용하거나 HTTPS로 접속해 주세요.');
      return;
    }
    if (state.streaming) return;
    let recognition;
    try {
      recognition = new SpeechRecognition();
    } catch (err) {
      showError((err && err.message) || '음성 인식을 시작하지 못했습니다.');
      return;
    }
    recognition.lang = 'ko-KR';
    recognition.continuous = false;
    recognition.interimResults = true;
    state.recognition = recognition;
    state.speechBaseText = els.input.value;
    state.speechResultParts = [];
    updateSpeechBtn();

    recognition.onresult = (event) => {
      if (state.recognition !== recognition) return;
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        state.speechResultParts[i] = {
          text: result[0].transcript || '',
          isFinal: !!result.isFinal,
        };
      }
      state.speechResultParts.length = event.results.length;
      renderSpeechDraft(true);
    };
    recognition.onerror = (event) => {
      if (state.recognition !== recognition) return;
      finishSpeechRecognition(recognition, false);
      if (event.error !== 'aborted') showError(speechErrorMessage(event.error));
    };
    recognition.onend = () => finishSpeechRecognition(recognition, false);

    try {
      recognition.start();
    } catch (err) {
      finishSpeechRecognition(recognition, false);
      showError((err && err.message) || '음성 인식을 시작하지 못했습니다.');
    }
  }

  function stopSpeechRecognition(preserveInput) {
    const recognition = state.recognition;
    if (!recognition) return;
    finishSpeechRecognition(recognition, false, preserveInput);
    try {
      recognition.stop();
    } catch (err) {
      showError('음성 인식을 중지하지 못했습니다. 다시 시도해 주세요.');
    }
  }

  function setStreaming(on) {
    state.streaming = on;
    updateSendBtn();
    updateSpeechBtn();
  }

  function showError(msg) {
    els.errorText.textContent = msg;
    els.errorBar.hidden = false;
  }

  function hideError() {
    els.errorBar.hidden = true;
  }

  els.errorClose.addEventListener('click', hideError);

  els.input.addEventListener('input', () => {
    if (state.recognition) {
      const editedValue = els.input.value;
      stopSpeechRecognition(true);
      els.input.value = editedValue;
    }
    autoGrow();
    updateSendBtn();
  });

  els.speechBtn.addEventListener('click', () => {
    if (state.recognition) stopSpeechRecognition();
    else startSpeechRecognition();
  });

  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      if (!state.streaming) sendMessage(els.input.value);
    }
  });

  els.sendBtn.addEventListener('click', () => {
    if (state.streaming) {
      if (state.controller) state.controller.abort();
    } else {
      sendMessage(els.input.value);
    }
  });

  function languageName(code) {
    const names = {
      'ko-KR': '한국어', 'en-US': '영어', 'ja-JP': '일본어',
      'zh-CN': '중국어', 'es-ES': '스페인어',
      'fr-FR': '프랑스어', 'de-DE': '독일어',
    };
    return names[code] || code;
  }

  function openConversationTranslation() {
    closeAttachMenu();
    els.conversationOverlay.hidden = false;
    els.conversationSourceText.textContent = '…';
    els.conversationTargetText.textContent = '…';
  }

  function stopConversationTranslation() {
    state.conversationShouldListen = false;
    const recognition = state.conversationRecognition;
    state.conversationRecognition = null;
    if (recognition) {
      try { recognition.stop(); } catch (err) {}
    }
    els.conversationToggle.textContent = '듣기 시작';
    els.conversationStatus.textContent = '마이크가 중지되었습니다.';
  }

  function closeConversationTranslation() {
    stopConversationTranslation();
    els.conversationOverlay.hidden = true;
  }

  async function translateConversationText(text) {
    if (!text || state.conversationBusy) return;
    const source = els.conversationSource.value;
    const target = els.conversationTarget.value;
    const prompt =
      '다음 문장을 ' + languageName(source) + '에서 ' + languageName(target) +
      '로 번역하세요. 번역문만 간결하게 답하세요.\n\n원문: ' + text;
    state.conversationBusy = true;
    els.conversationStatus.textContent = '번역 중…';
    const assistant = { role: 'assistant', content: '', thinking: '' };
    try {
      const res = await fetch(
        state.config.baseUrl.replace(/\/+$/, '') + '/v1/messages',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'anthropic-version': '2023-06-01',
            'authorization': 'Bearer ' + state.config.token,
          },
          body: JSON.stringify({
            model: state.config.model,
            max_tokens: 1024,
            stream: true,
            system: '번역 전용 어시스턴트입니다. 번역문만 자연스럽게 답하고 설명을 붙이지 마세요.',
            messages: [{ role: 'user', content: prompt }],
          }),
        }
      );
      if (!res.ok) throw new Error('번역 요청 실패 (' + res.status + ')');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          handleSse(raw, assistant, () => {
            els.conversationTargetText.textContent = assistant.content;
          });
        }
      }
      els.conversationStatus.textContent = '계속 듣는 중…';
    } catch (err) {
      els.conversationStatus.textContent = (err && err.message) || '번역 중 오류가 발생했습니다.';
    } finally {
      state.conversationBusy = false;
    }
  }

  function startConversationTranslation() {
    if (!SpeechRecognition) {
      showError('이 브라우저는 음성 인식을 지원하지 않습니다.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = els.conversationSource.value;
    recognition.continuous = true;
    recognition.interimResults = true;
    state.conversationRecognition = recognition;
    state.conversationShouldListen = true;
    els.conversationToggle.textContent = '듣기 중지';
    els.conversationStatus.textContent = '말씀해 주세요…';

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          const text = result[0].transcript.trim();
          els.conversationSourceText.textContent = text;
          els.conversationTargetText.textContent = '번역 중…';
          translateConversationText(text);
        } else {
          interim += result[0].transcript;
        }
      }
      if (interim) els.conversationSourceText.textContent = interim;
    };
    recognition.onerror = (event) => {
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        els.conversationStatus.textContent = '음성 인식 오류: ' + event.error;
      }
    };
    recognition.onend = () => {
      if (state.conversationShouldListen && state.conversationRecognition === recognition) {
        try { recognition.start(); } catch (err) {}
      }
    };
    try {
      recognition.start();
    } catch (err) {
      stopConversationTranslation();
      els.conversationStatus.textContent = '마이크를 시작하지 못했습니다.';
    }
  }

  function toggleConversationTranslation() {
    if (state.conversationShouldListen) stopConversationTranslation();
    else startConversationTranslation();
  }

  els.attachBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleAttachMenu();
  });
  els.filePickBtn.addEventListener('click', () => {
    closeAttachMenu();
    els.fileInput.click();
  });
  els.cameraPickBtn.addEventListener('click', () => {
    openCameraTranslation();
  });
  els.fileInput.addEventListener('change', () => {
    addFiles(els.fileInput.files);
    els.fileInput.value = '';
  });
  els.cameraClose.addEventListener('click', closeCameraTranslation);
  els.cameraCapture.addEventListener('click', () => captureCameraFrame(true));
  els.cameraToggle.addEventListener('click', toggleLiveCameraTranslation);
  els.cameraOverlay.addEventListener('click', (e) => {
    if (e.target === els.cameraOverlay) closeCameraTranslation();
  });
  els.conversationPickBtn.addEventListener('click', openConversationTranslation);
  els.conversationClose.addEventListener('click', closeConversationTranslation);
  els.conversationToggle.addEventListener('click', toggleConversationTranslation);
  els.conversationSwap.addEventListener('click', () => {
    if (state.conversationShouldListen) stopConversationTranslation();
    const source = els.conversationSource.value;
    els.conversationSource.value = els.conversationTarget.value;
    els.conversationTarget.value = source;
    els.conversationSourceText.textContent = '…';
    els.conversationTargetText.textContent = '…';
  });
  els.conversationSource.addEventListener('change', () => {
    if (state.conversationShouldListen) stopConversationTranslation();
  });
  els.conversationOverlay.addEventListener('click', (e) => {
    if (e.target === els.conversationOverlay) closeConversationTranslation();
  });
  document.addEventListener('click', (e) => {
    if (!els.attachMenu.hidden && !els.attachMenu.contains(e.target) && e.target !== els.attachBtn) {
      closeAttachMenu();
    }
  });

  // ---------- copy buttons (delegated) ----------

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch (e) {
      // ignore
    }
    document.body.removeChild(ta);
  }

  els.messages.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('.copy-btn') : null;
    if (!btn) return;
    const block = btn.closest('.code-block');
    const code = block ? block.querySelector('pre code') : null;
    if (!code) return;
    copyText(code.textContent).then(() => {
      btn.textContent = '복사됨';
      setTimeout(() => {
        btn.textContent = '복사';
      }, 1500);
    });
  });

  // ---------- streaming ----------

  function handleSse(raw, assistant, onUpdate) {
    let event = '';
    let data = '';
    for (const line of raw.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return;
    let obj;
    try {
      obj = JSON.parse(data);
    } catch (e) {
      return;
    }
    const type = obj.type || event;
    if (type === 'content_block_start' && obj.content_block) {
      const cb = obj.content_block;
      if (cb.type === 'text' && cb.text) {
        assistant.content += cb.text;
        onUpdate();
      } else if (cb.type === 'thinking' && cb.thinking) {
        assistant.thinking += cb.thinking;
        onUpdate();
      }
    } else if (type === 'content_block_delta' && obj.delta) {
      const d = obj.delta;
      if (d.type === 'text_delta' && d.text) {
        assistant.content += d.text;
        onUpdate();
      } else if (d.type === 'thinking_delta' && d.thinking) {
        assistant.thinking += d.thinking;
        onUpdate();
      }
    } else if (type === 'error') {
      const msg = (obj.error && obj.error.message) || '스트리밍 오류가 발생했습니다.';
      const err = new Error(msg);
      err.name = 'StreamError';
      throw err;
    }
  }

  async function sendMessage(text, hiddenPrompt) {
    if (state.recognition) {
      stopSpeechRecognition(true);
      text = els.input.value;
    }
    text = (text || '').trim();
    if ((!text && state.attachments.length === 0) || state.streaming) return;

    if (!state.config.token) {
      openSettings();
      return;
    }

    let conv = currentConv();
    if (!conv) {
      conv = { id: uid(), title: '', createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
      state.convs.unshift(conv);
      state.currentId = conv.id;
    }
    if (!conv.title) {
      conv.title = (text || state.attachments.map((a) => a.name).join(', ')).slice(0, 28);
    }

    conv.messages.push({
      role: 'user',
      content: text,
      requestPrompt: hiddenPrompt || '',
      attachments: state.attachments.map((attachment) => Object.assign({}, attachment)),
    });
    const assistant = { role: 'assistant', content: '', thinking: '' };
    conv.messages.push(assistant);
    conv.updatedAt = Date.now();
    save();

    els.input.value = '';
    state.attachments = [];
    renderAttachmentPreview();
    autoGrow();
    state.stick = true;
    hideError();
    setStreaming(true);
    renderAll();
    scrollToBottom(true);

    const history = conv.messages
      .slice(0, -1)
      .map((m) => {
        if (m.role !== 'user' || !Array.isArray(m.attachments) || !m.attachments.length) {
          return { role: m.role, content: m.content };
        }
        const content = [];
        if (m.requestPrompt || m.content) {
          content.push({ type: 'text', text: m.requestPrompt || m.content });
        }
        m.attachments.forEach((attachment) => {
          if (attachment.kind === 'image') {
            content.push({
              type: 'image',
              source: { type: 'base64', media_type: attachment.mediaType, data: attachment.data },
            });
          } else if (attachment.kind === 'document') {
            content.push({
              type: 'document',
              source: { type: 'base64', media_type: 'application/pdf', data: attachment.data },
            });
          } else if (attachment.kind === 'text') {
            content.push({
              type: 'text',
              text: '첨부 파일 [' + attachment.name + ']:\n' + (attachment.text || ''),
            });
          }
        });
        return { role: m.role, content: content };
      });

    const endpoint = state.config.baseUrl.replace(/\/+$/, '') + '/v1/messages';
    const controller = new AbortController();
    state.controller = controller;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'anthropic-version': '2023-06-01',
          'authorization': 'Bearer ' + state.config.token,
        },
        body: JSON.stringify({
          model: state.config.model,
          max_tokens: 4096,
          stream: true,
          system: SYSTEM_PROMPT,
          messages: history,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = '';
        try {
          const bodyText = await res.text();
          try {
            const j = JSON.parse(bodyText);
            detail =
              (j && j.error && (j.error.message || (typeof j.error === 'string' ? j.error : ''))) ||
              (j && j.message) ||
              bodyText;
          } catch (e) {
            detail = bodyText;
          }
        } catch (e) {
          // ignore body read failure
        }
        throw new Error('요청 실패 (' + res.status + ')' + (detail ? '\n' + String(detail).slice(0, 400) : ''));
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let raf = null;
      const schedule = () => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = null;
          const bodyEl = els.messages.querySelector('.message.assistant:last-child .assistant-body');
          if (bodyEl) bodyEl.innerHTML = assistantHtml(assistant, true);
          if (!els.cameraOverlay.hidden && els.cameraTranslation) {
            if (assistant.content) els.cameraTranslation.textContent = assistant.content;
          }
          scrollToBottom(false);
        });
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          handleSse(raw, assistant, schedule);
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (!assistant.content && !assistant.thinking) assistant.content = '*중단됨*';
      } else {
        if (!assistant.content && !assistant.thinking) {
          conv.messages.pop();
        }
        showError((err && err.message) || String(err));
      }
    } finally {
      if (state.controller === controller) state.controller = null;
      setStreaming(false);
      conv.updatedAt = Date.now();
      save();
      renderAll();
      scrollToBottom(false);
      if (!els.cameraOverlay.hidden) {
        if (assistant.content) els.cameraTranslation.textContent = assistant.content;
        els.cameraStatus.textContent = state.cameraInterval
          ? '실시간 번역 중…'
          : '카메라가 준비되었습니다.';
      }
    }
  }

  // ---------- conversations / drawer ----------

  function openDrawer() {
    renderConvList();
    els.drawer.classList.add('open');
    els.drawer.setAttribute('aria-hidden', 'false');
    els.drawerOverlay.hidden = false;
  }

  function closeDrawer() {
    els.drawer.classList.remove('open');
    els.drawer.setAttribute('aria-hidden', 'true');
    els.drawerOverlay.hidden = true;
  }

  function selectConv(id) {
    if (state.controller) state.controller.abort();
    state.currentId = id;
    state.stick = true;
    save();
    renderAll();
    closeDrawer();
    scrollToBottom(true);
  }

  function newChat() {
    if (state.controller) state.controller.abort();
    state.currentId = null;
    state.stick = true;
    save();
    renderAll();
    closeDrawer();
    els.input.focus();
  }

  function deleteConv(id) {
    if (!confirm('이 대화를 삭제할까요?')) return;
    if (state.controller && state.currentId === id) state.controller.abort();
    state.convs = state.convs.filter((c) => c.id !== id);
    if (state.currentId === id) state.currentId = null;
    save();
    renderAll();
  }

  els.menuBtn.addEventListener('click', openDrawer);
  els.drawerClose.addEventListener('click', closeDrawer);
  els.drawerOverlay.addEventListener('click', closeDrawer);
  els.drawerNew.addEventListener('click', newChat);
  els.newChatBtn.addEventListener('click', newChat);
  els.drawerSettings.addEventListener('click', () => {
    closeDrawer();
    openSettings();
  });

  // ---------- service worker ----------

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // offline shell is optional
      });
    });
  }

  // ---------- init ----------

  function init() {
    loadConfig();
    load();
    renderAll();
    updateSendBtn();
    updateSpeechBtn();
    scrollToBottom(true);
    if (!state.config.token) openSettings();
  }

  init();
})();
