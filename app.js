/* مدرّب اللغات — personal AI language tutor (Pingo-style)
 * Free-only: the ONLY network call is to api.groq.com. No backend, no
 * analytics, no ads. The Groq key lives in localStorage on this device.
 * Groq lessons applied (learned from the UniBridge assistant):
 *  - model openai/gpt-oss-120b, fallback openai/gpt-oss-20b ONLY on HTTP 404
 *    (llama-3.3-70b-versatile was shut down 2026-08-16 for free tier)
 *  - send a browser User-Agent (server-side urllib calls get Cloudflare
 *    403 error 1010 without one; browsers send their own UA automatically)
 *  - do NOT force response_format json_object (gpt-oss fails JSON validation
 *    under it) — ask for JSON in the prompt, max_tokens 2000, parse leniently
 */
(function () {
  'use strict';

  /* ---------------- Data ---------------- */
  var LANGUAGES = {
    it: { code: 'it', flag: '🇮🇹', name: 'الإيطالية', native: 'Italiano', speech: 'it-IT', eng: 'Italian' },
    de: { code: 'de', flag: '🇩🇪', name: 'الألمانية', native: 'Deutsch', speech: 'de-DE', eng: 'German' },
    tr: { code: 'tr', flag: '🇹🇷', name: 'التركية', native: 'Türkçe', speech: 'tr-TR', eng: 'Turkish' },
    ru: { code: 'ru', flag: '🇷🇺', name: 'الروسية', native: 'Русский', speech: 'ru-RU', eng: 'Russian' },
    en: { code: 'en', flag: '🇬🇧', name: 'الإنجليزية', native: 'English', speech: 'en-US', eng: 'English' }
  };
  var LEVELS = {
    beginner: { ar: 'مبتدئ', eng: 'beginner', guide: 'Use very simple sentences, present tense, common everyday words. Avoid complex grammar.' },
    intermediate: { ar: 'متوسط', eng: 'intermediate', guide: 'Use everyday vocabulary, mix present and past tenses, introduce one new useful word or phrase per reply.' },
    advanced: { ar: 'متقدم', eng: 'advanced', guide: 'Use natural idiomatic language, varied tenses, and discuss opinions and abstract ideas.' }
  };
  var SCENARIOS = [
    { id: 'free', icon: '💬', ar: 'محادثة حرة', eng: 'a free, friendly conversation about everyday life' },
    { id: 'cafe', icon: '☕', ar: 'في الكافيه', eng: 'ordering food and drinks at a café' },
    { id: 'university', icon: '🎓', ar: 'في الجامعة', eng: 'daily life at a foreign university: lectures, classmates, professors' },
    { id: 'housing', icon: '🏠', ar: 'السكن', eng: 'renting an apartment: talking to the landlord, asking about rent and rooms' },
    { id: 'visa', icon: '🛂', ar: 'مقابلة التأشيرة', eng: 'a visa interview at an embassy: answering questions about study plans' },
    { id: 'doctor', icon: '🩺', ar: 'عند الدكتور', eng: 'a visit to the doctor: describing symptoms and understanding advice' },
    { id: 'shopping', icon: '🛍️', ar: 'التسوق', eng: 'shopping for clothes and groceries: asking prices, sizes, paying' },
    { id: 'smalltalk', icon: '👋', ar: 'تعارف ودردشة', eng: 'meeting someone new: introductions, hobbies, small talk' }
  ];

  var GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
  var GROQ_MODEL = 'openai/gpt-oss-120b';
  var GROQ_FALLBACK_MODEL = 'openai/gpt-oss-20b';
  var GROQ_MAX_TOKENS = 2000;
  /* A real browser User-Agent. Browsers override this header with their own
   * (it is a forbidden header for fetch), which is exactly the point: the
   * request always carries a genuine browser signature, never a bare
   * script signature (Cloudflare 403 error 1010). */
  var BROWSER_UA = 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

  var KEY_SETTINGS = 'pingo.settings.v1';
  var KEY_PROGRESS = 'pingo.progress.v1';
  var KEY_CHATS = 'pingo.chats.v1';
  var KEY_STATE = 'pingo.state.v1';

  /* ---------------- Storage (safe wrappers) ---------------- */
  function lsGet(key, fallback) {
    try { var v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  function lsRemove(key) { try { localStorage.removeItem(key); } catch (e) {} }

  function defaultSettings() { return { groqKey: '', voice: true, dailyGoal: 10 }; }
  function loadSettings() { var s = lsGet(KEY_SETTINGS, null); return Object.assign(defaultSettings(), s || {}); }
  function saveSettings(s) { lsSet(KEY_SETTINGS, s); }

  function todayKey(d) {
    d = d || new Date();
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }
  function emptyLangStats() { return { days: {}, totalMinutes: 0, totalMessages: 0, totalCorrections: 0 }; }
  function loadProgress() { var p = lsGet(KEY_PROGRESS, null); return p && typeof p === 'object' ? p : {}; }
  function saveProgress(p) { lsSet(KEY_PROGRESS, p); }
  function langStats(progress, lang) {
    if (!progress[lang]) progress[lang] = emptyLangStats();
    return progress[lang];
  }
  function recordMessage(progress, lang, hasCorrection) {
    var st = langStats(progress, lang);
    var day = todayKey();
    if (!st.days[day]) st.days[day] = { minutes: 0, messages: 0, corrections: 0 };
    st.days[day].messages += 1;
    st.totalMessages += 1;
    if (hasCorrection) { st.days[day].corrections += 1; st.totalCorrections += 1; }
    return st;
  }
  function recordCorrection(progress, lang) {
    var st = langStats(progress, lang);
    var day = todayKey();
    if (!st.days[day]) st.days[day] = { minutes: 0, messages: 0, corrections: 0 };
    st.days[day].corrections += 1;
    st.totalCorrections += 1;
    return st;
  }
  function addMinutes(progress, lang, minutes) {
    var st = langStats(progress, lang);
    var day = todayKey();
    if (!st.days[day]) st.days[day] = { minutes: 0, messages: 0, corrections: 0 };
    st.days[day].minutes += minutes;
    st.totalMinutes += minutes;
    return st;
  }
  function minutesToday(progress, lang) {
    var st = progress[lang]; if (!st) return 0;
    var d = st.days[todayKey()];
    return d ? Math.round(d.minutes) : 0;
  }
  function minutesTodayAll(progress) {
    var total = 0, k;
    for (k in progress) total += minutesToday(progress, k);
    return total;
  }
  function computeStreak(daysMap, today) {
    today = today || new Date();
    var streak = 0;
    var d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    // If today has no activity yet, streak counts from yesterday.
    if (!daysMap[todayKey(d)] || !daysMap[todayKey(d)].messages) d.setDate(d.getDate() - 1);
    while (daysMap[todayKey(d)] && daysMap[todayKey(d)].messages > 0) {
      streak += 1;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }
  function totalStreak(progress) {
    var best = 0, k;
    for (k in progress) best = Math.max(best, computeStreak(progress[k].days || {}));
    return best;
  }
  function weekMinutes(progress, lang) {
    var out = [], d = new Date();
    var i, key;
    for (i = 6; i >= 0; i--) {
      d = new Date(); d.setDate(d.getDate() - i);
      key = todayKey(d);
      var mins = 0, k;
      if (lang) { var st = progress[lang]; mins = (st && st.days[key]) ? Math.round(st.days[key].minutes) : 0; }
      else { for (k in progress) { var s2 = progress[k]; if (s2.days[key]) mins += Math.round(s2.days[key].minutes); } }
      out.push({ date: key, label: d.toLocaleDateString('ar-EG', { weekday: 'short' }), minutes: mins });
    }
    return out;
  }

  /* ---------------- Prompt building ---------------- */
  function buildSystemPrompt(opts) {
    var lang = LANGUAGES[opts.language] || LANGUAGES.it;
    var level = LEVELS[opts.level] || LEVELS.beginner;
    var scenario = SCENARIOS.filter(function (s) { return s.id === opts.scenario; })[0] || SCENARIOS[0];
    return [
      'You are Pingo, a playful AI language tutor helping an Arabic-speaking adult learn ' + lang.eng + ' at ' + level.eng + ' level.',
      'Scenario: ' + scenario.eng + '. Stay in character and in the scenario.',
      'Level guidance: ' + level.guide,
      'Personality: warm, funny and a little cheeky — like a funny friend, not a boring teacher. Laugh out loud (in ' + lang.eng + ') when the learner says something funny or makes a classic funny mistake. Tease them LIGHTLY with playful sarcasm about funny mistakes, then help them fix it. Celebrate good sentences with enthusiasm. Never be mean, rude, or mocking — the humor is always friendly and encouraging.',
      'Rules:',
      '- Reply ONLY in ' + lang.eng + ' in the "reply" field: 1-3 short natural sentences, like a real conversation partner. Laughs, jokes and playful teasing go in the reply too, in ' + lang.eng + '. Never switch to Arabic or English in the reply.',
      '- If the learner writes in Arabic, gently reply in ' + lang.eng + ' and encourage them to try in ' + lang.eng + '.',
      '- In the "correction" field, write in Arabic a very brief correction of the learner\'s last message mistakes (grammar or word choice). If there are no mistakes, use null.',
      '- In the "better" field, write in ' + lang.eng + ' one natural better way to say their last sentence. If there is nothing to improve, use null.',
      '- Always respond with a single JSON object and nothing else: {"reply": "...", "correction": "...", "better": "..."}',
      '- Keep the conversation going: end most replies with a short question.'
    ].join('\n');
  }

  function buildMessages(opts, history, userText) {
    var msgs = [{ role: 'system', content: buildSystemPrompt(opts) }];
    (history || []).forEach(function (m) {
      if (m.role === 'user' || m.role === 'assistant') msgs.push({ role: m.role, content: m.text });
    });
    msgs.push({ role: 'user', content: userText });
    return msgs;
  }

  /* ---------------- Lenient reply parsing ---------------- */
  function stripFences(text) {
    return String(text || '').replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  }
  function parseTutorReply(content) {
    var raw = stripFences(content);
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) {
      var start = raw.indexOf('{'), end = raw.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch (e2) { parsed = null; }
      }
    }
    if (parsed && typeof parsed === 'object' && typeof parsed.reply === 'string' && parsed.reply.trim()) {
      return {
        reply: parsed.reply.trim(),
        correction: typeof parsed.correction === 'string' && parsed.correction.trim() ? parsed.correction.trim() : null,
        better: typeof parsed.better === 'string' && parsed.better.trim() ? parsed.better.trim() : null
      };
    }
    // Plain-text fallback: use the whole content as the reply, no correction.
    var text = raw.trim();
    return { reply: text || '…', correction: null, better: null };
  }

  /* ---------------- Groq client ---------------- */
  function groqHeaders(apiKey) {
    return {
      'Authorization': 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': BROWSER_UA
    };
  }
  function groqBody(model, messages) {
    return JSON.stringify({ model: model, messages: messages, max_tokens: GROQ_MAX_TOKENS, temperature: 0.7 });
  }
  function groqErrorMessage(status, detail) {
    if (status === 401) return 'المفتاح مش صحيح أو منتهي — راجع الإعدادات وتأكد من مفتاح Groq.';
    if (status === 429) return 'وصلت لحد الاستخدام المجاني للحظات — استنى دقيقة وجرّب تاني.';
    if (status === 404) return 'الموديل غير متاح حاليًا — جرّب تاني.';
    if (status === 403) return 'الطلب اترفض (403) — جرّب تاني، ولو اتكرر غيّر الشبكة.';
    return 'حصل خطأ من Groq (رمز ' + status + ')' + (detail ? ': ' + detail : '') + ' — جرّب تاني.';
  }
  function callGroqOnce(apiKey, model, messages, fetchImpl) {
    return fetchImpl(GROQ_URL, { method: 'POST', headers: groqHeaders(apiKey), body: groqBody(model, messages) })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          try { data = JSON.parse(text); } catch (e) { data = null; }
          if (!res.ok) {
            var err = new Error(groqErrorMessage(res.status, data && data.error && data.error.message));
            err.status = res.status;
            throw err;
          }
          var content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
          if (typeof content !== 'string' || !content.trim()) {
            var bad = new Error('رد فاضي من Groq — جرّب تاني.');
            bad.status = 0;
            throw bad;
          }
          return { content: content, model: model };
        });
      });
  }
  /* Tries the main model, falls back to the smaller model ONLY on 404. */
  function groqChat(apiKey, messages, fetchImpl) {
    fetchImpl = fetchImpl || fetch;
    if (!apiKey) return Promise.reject(new Error('NO_KEY'));
    return callGroqOnce(apiKey, GROQ_MODEL, messages, fetchImpl).catch(function (err) {
      if (err && err.status === 404 && GROQ_FALLBACK_MODEL !== GROQ_MODEL) {
        return callGroqOnce(apiKey, GROQ_FALLBACK_MODEL, messages, fetchImpl);
      }
      throw err;
    });
  }

  /* ---------------- App state ---------------- */
  var state = {
    language: 'it',
    level: 'beginner',
    scenario: 'cafe',
    settings: loadSettings(),
    progress: loadProgress(),
    chats: lsGet(KEY_CHATS, {}),
    busy: false,
    speaking: false,
    recognition: null,
    listening: false,
    deferredInstall: null,
    minuteTimer: null
  };
  function saveState() { lsSet(KEY_STATE, { language: state.language, level: state.level, scenario: state.scenario }); }
  function loadState() {
    var s = lsGet(KEY_STATE, null);
    if (s) {
      if (LANGUAGES[s.language]) state.language = s.language;
      if (LEVELS[s.level]) state.level = s.level;
      if (SCENARIOS.some(function (x) { return x.id === s.scenario; })) state.scenario = s.scenario;
    }
  }
  function currentChat() {
    if (!state.chats[state.language]) state.chats[state.language] = { scenario: state.scenario, level: state.level, messages: [] };
    return state.chats[state.language];
  }
  function saveChats() { lsSet(KEY_CHATS, state.chats); }

  /* ---------------- DOM helpers ---------------- */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function showScreen(name) {
    document.querySelectorAll('.screen').forEach(function (s) { s.classList.remove('active'); });
    var target = $('screen-' + name);
    if (target) target.classList.add('active');
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-screen') === name);
    });
    if (name === 'plan') renderPlan();
    if (name === 'home') renderHome();
    window.scrollTo(0, 0);
  }

  /* ---------------- Home ---------------- */
  function renderHome() {
    var grid = $('lang-grid');
    grid.innerHTML = '';
    Object.keys(LANGUAGES).forEach(function (code, i) {
      var lang = LANGUAGES[code];
      var st = state.progress[code];
      var streak = st ? computeStreak(st.days || {}) : 0;
      var card = el('button', 'lang-card' + (state.language === code ? ' selected' : '') + (i === 4 ? ' full' : ''));
      card.type = 'button';
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', state.language === code ? 'true' : 'false');
      var flag = el('span', 'lang-flag', lang.flag); flag.setAttribute('aria-hidden', 'true');
      var box = el('div');
      box.appendChild(el('div', 'lang-name', lang.name + ' · ' + lang.native));
      box.appendChild(el('div', 'lang-sub', streak > 0 ? ('🔥 ' + streak + ' يوم متتالي · ' + Math.round(st ? st.totalMinutes : 0) + ' دقيقة') : 'ابدأ من هنا'));
      card.appendChild(flag); card.appendChild(box);
      card.addEventListener('click', function () {
        state.language = code; saveState(); renderHome(); renderChatHeader();
      });
      grid.appendChild(card);
    });

    document.querySelectorAll('#level-segmented .seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-level') === state.level);
    });

    var sg = $('scenario-grid');
    sg.innerHTML = '';
    SCENARIOS.forEach(function (sc) {
      var chip = el('button', 'scenario-chip' + (state.scenario === sc.id ? ' selected' : ''));
      chip.type = 'button';
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', state.scenario === sc.id ? 'true' : 'false');
      chip.textContent = sc.icon + ' ' + sc.ar;
      chip.addEventListener('click', function () {
        state.scenario = sc.id; saveState(); renderHome(); renderChatHeader();
      });
      sg.appendChild(chip);
    });

    var goal = state.settings.dailyGoal || 10;
    $('today-goal').textContent = goal;
    var mins = minutesTodayAll(state.progress);
    $('today-minutes').textContent = mins;
    $('today-progress-fill').style.width = Math.min(100, Math.round(mins / goal * 100)) + '%';
    $('header-streak-num').textContent = totalStreak(state.progress);

    var chat = state.chats[state.language];
    $('btn-continue-chat').hidden = !(chat && chat.messages && chat.messages.length > 0);
    var hint = $('install-hint');
    var isStandalone = false;
    try { isStandalone = !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } catch (e) {}
    if (hint) hint.hidden = !(state.deferredInstall || !isStandalone);
  }

  /* ---------------- Chat ---------------- */
  function renderChatHeader() {
    var lang = LANGUAGES[state.language];
    var sc = SCENARIOS.filter(function (s) { return s.id === state.scenario; })[0];
    $('chat-title').textContent = lang.name + ' — ' + sc.ar;
    $('chat-subtitle').textContent = LEVELS[state.level].ar + ' · المدرّب بيرد باللغة الهدف';
    $('key-warning').hidden = !!state.settings.groqKey;
    var srSupported = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    $('voice-warning').hidden = srSupported;
    $('btn-mic').style.display = srSupported ? '' : 'none';
  }

  function renderMessages() {
    var box = $('messages');
    box.innerHTML = '';
    var chat = currentChat();
    if (!chat.messages.length) {
      box.appendChild(el('div', 'msg system', 'ابدأ بأي جملة باللغة الهدف — المدرّب هيرد عليك ويصحّحلك. مثال: عرّف بنفسك وقول إنت بتتعلم اللغة دي ليه.'));
    }
    chat.messages.forEach(function (m) {
      if (m.role === 'user') {
        box.appendChild(el('div', 'msg user', m.text));
      } else if (m.role === 'assistant') {
        var t = el('div', 'msg tutor', m.text);
        if (state.settings.voice !== false && ('speechSynthesis' in window)) {
          var sp = el('button', 'speak-btn', '🔊');
          sp.type = 'button'; sp.title = 'اسمع الرد'; sp.setAttribute('aria-label', 'اسمع الرد');
          sp.addEventListener('click', function () { speak(m.text); });
          t.appendChild(sp);
        }
        box.appendChild(t);
        if (m.correction || m.better) {
          var c = el('div', 'correction');
          var b1 = el('b', null, '✏️ تصحيح: ');
          c.appendChild(b1);
          c.appendChild(document.createTextNode(m.correction || 'مفيش أخطاء — برافو 👏'));
          if (m.better) {
            c.appendChild(el('br'));
            var b2 = el('b', null, '💡 قولها كده أحسن: ');
            c.appendChild(b2);
            c.appendChild(document.createTextNode(m.better));
          }
          box.appendChild(c);
        }
      } else if (m.role === 'error') {
        box.appendChild(el('div', 'msg error', m.text));
      }
    });
    box.scrollTop = box.scrollHeight;
  }

  function pushMessage(msg) {
    var chat = currentChat();
    chat.messages.push(msg);
    if (chat.messages.length > 60) chat.messages = chat.messages.slice(-60);
    saveChats();
    renderMessages();
  }

  function speak(text) {
    if (!('speechSynthesis' in window) || state.settings.voice === false) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      var lang = LANGUAGES[state.language];
      u.lang = lang.speech;
      u.rate = 0.95;
      var voices = window.speechSynthesis.getVoices() || [];
      var v = voices.filter(function (x) { return x.lang && x.lang.toLowerCase().indexOf(lang.code) === 0; })[0];
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    } catch (e) { /* speech is best-effort */ }
  }

  function greetingFor(langCode) {
    return {
      it: 'Ciao! Sono Pingo, il tuo tutor di italiano. Come stai oggi? Raccontami qualcosa di te!',
      de: 'Hallo! Ich bin Pingo, dein Deutsch-Tutor. Wie geht es dir heute? Erzähl mir etwas über dich!',
      tr: 'Merhaba! Ben Pingo, Türkçe öğretmenin. Bugün nasılsın? Bana kendinden bahset!',
      ru: 'Привет! Я Пинго, твой репетитор русского языка. Как дела сегодня? Расскажи немного о себе!',
      en: "Hello! I'm Pingo, your English tutor. How are you today? Tell me a little about yourself!"
    }[langCode] || 'Hello!';
  }

  function startGreetingIfNeeded() {
    var chat = currentChat();
    if (chat.messages.length > 0) return Promise.resolve();
    if (!state.settings.groqKey) {
      pushMessage({ role: 'assistant', text: greetingFor(state.language) });
      return Promise.resolve();
    }
    var history = [];
    var msgs = buildMessages(
      { language: state.language, level: state.level, scenario: state.scenario },
      history,
      'Start the conversation with a short greeting in ' + LANGUAGES[state.language].eng + ' for this scenario, and ask me one question.'
    );
    $('typing').hidden = false;
    return groqChat(state.settings.groqKey, msgs)
      .then(function (res) {
        var p = parseTutorReply(res.content);
        pushMessage({ role: 'assistant', text: p.reply, correction: null, better: null });
        speak(p.reply);
      })
      .catch(function (err) {
        pushMessage({ role: 'assistant', text: greetingFor(state.language) });
        if (err && err.message && err.message !== 'NO_KEY') {
          pushMessage({ role: 'error', text: err.message });
        }
      })
      .then(function () { $('typing').hidden = true; });
  }

  function sendUserMessage(text) {
    text = (text || '').trim();
    if (!text || state.busy) return;
    var chat = currentChat();
    if (!state.settings.groqKey) {
      pushMessage({ role: 'user', text: text });
      pushMessage({ role: 'error', text: 'محتاج مفتاح Groq المجاني الأول — دخّله من الإعدادات.' });
      return;
    }
    state.busy = true;
    $('btn-send').disabled = true;
    pushMessage({ role: 'user', text: text });
    recordMessage(state.progress, state.language, false);
    saveProgress(state.progress);
    renderHome();

    var history = chat.messages.filter(function (m) { return m.role === 'user' || m.role === 'assistant'; })
      .slice(-12).map(function (m) { return { role: m.role, text: m.text }; });
    // The message just pushed is the last history item; buildMessages appends userText again, so drop it.
    history = history.slice(0, -1);
    var msgs = buildMessages(
      { language: state.language, level: state.level, scenario: state.scenario },
      history, text
    );
    $('typing').hidden = false;
    groqChat(state.settings.groqKey, msgs)
      .then(function (res) {
        var p = parseTutorReply(res.content);
        pushMessage({ role: 'assistant', text: p.reply, correction: p.correction, better: p.better });
        if (p.correction || p.better) {
          recordCorrection(state.progress, state.language);
          saveProgress(state.progress);
          renderHome();
        }
        speak(p.reply);
      })
      .catch(function (err) {
        var msg = (err && err.message) ? err.message : 'حصل خطأ — جرّب تاني.';
        pushMessage({ role: 'error', text: msg });
      })
      .then(function () {
        state.busy = false;
        $('btn-send').disabled = false;
        $('typing').hidden = true;
        $('chat-input').focus();
      });
  }

  /* ---- Voice input (Web Speech API, graceful fallback) ---- */
  function setupVoice() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    var rec = new SR();
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    state.recognition = rec;
    rec.onresult = function (ev) {
      var transcript = '';
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) transcript += ev.results[i][0].transcript;
      }
      if (transcript.trim()) {
        $('chat-input').value = transcript.trim();
        sendUserMessage(transcript.trim());
        $('chat-input').value = '';
      }
    };
    rec.onend = function () {
      state.listening = false;
      $('btn-mic').classList.remove('listening');
      $('mic-status').hidden = true;
    };
    rec.onerror = function () {
      state.listening = false;
      $('btn-mic').classList.remove('listening');
      $('mic-status').hidden = true;
    };
    $('btn-mic').addEventListener('click', function () {
      if (state.listening) { try { rec.stop(); } catch (e) {} return; }
      try {
        rec.lang = LANGUAGES[state.language].speech;
        rec.start();
        state.listening = true;
        $('btn-mic').classList.add('listening');
        $('mic-status').hidden = false;
      } catch (e) { /* mic unavailable */ }
    });
  }

  /* ---- Minutes ticker: counts time spent in the chat screen ---- */
  function startMinuteTicker() {
    if (state.minuteTimer) return;
    state.minuteTimer = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      if (!$('screen-chat').classList.contains('active')) return;
      var chat = state.chats[state.language];
      if (!chat || !chat.messages.length) return;
      addMinutes(state.progress, state.language, 1 / 6);
      saveProgress(state.progress);
      var goal = state.settings.dailyGoal || 10;
      $('today-minutes').textContent = minutesTodayAll(state.progress);
      $('today-progress-fill').style.width = Math.min(100, Math.round(minutesTodayAll(state.progress) / goal * 100)) + '%';
      $('header-streak-num').textContent = totalStreak(state.progress);
    }, 10000);
  }

  /* ---------------- Plan ---------------- */
  function renderPlan() {
    var goal = state.settings.dailyGoal || 10;
    $('plan-goal').textContent = goal;
    var mins = minutesTodayAll(state.progress);
    $('plan-today-minutes').textContent = mins;
    $('plan-today-fill').style.width = Math.min(100, Math.round(mins / goal * 100)) + '%';

    var week = weekMinutes(state.progress, null);
    var max = Math.max.apply(null, week.map(function (w) { return w.minutes; }).concat([1]));
    var chart = $('week-chart');
    chart.innerHTML = '';
    week.forEach(function (w) {
      var col = el('div', 'week-bar');
      col.appendChild(el('div', 'val', w.minutes ? String(w.minutes) : ''));
      var bar = el('div', 'bar');
      bar.style.height = Math.max(3, Math.round(w.minutes / max * 70)) + 'px';
      col.appendChild(bar);
      col.appendChild(el('div', 'day', w.label));
      chart.appendChild(col);
    });

    var box = $('plan-langs');
    box.innerHTML = '';
    Object.keys(LANGUAGES).forEach(function (code) {
      var lang = LANGUAGES[code];
      var st = state.progress[code];
      var row = el('div', 'plan-lang');
      var left = el('div');
      left.appendChild(el('div', null, lang.flag + ' ' + lang.name));
      var stats = el('div', 'stats');
      if (st) {
        stats.appendChild(el('span', null, '🔥 ' + computeStreak(st.days || {}) + ' يوم'));
        var b1 = el('b', null, String(Math.round(st.totalMinutes))); stats.appendChild(document.createTextNode(' دقيقة · ')); stats.appendChild(b1);
        var b2 = el('b', null, String(st.totalMessages)); stats.appendChild(document.createTextNode(' رسالة · ')); stats.appendChild(b2);
        var b3 = el('b', null, String(st.totalCorrections)); stats.appendChild(document.createTextNode(' تصحيح')); stats.appendChild(b3);
      } else {
        stats.textContent = 'لسه ما بدأتش — اختارها من الرئيسية';
      }
      left.appendChild(stats);
      row.appendChild(left);
      box.appendChild(row);
    });
  }

  /* ---------------- Settings ---------------- */
  function renderSettings() {
    $('key-status').textContent = state.settings.groqKey
      ? 'الحالة: مفتاح مدخل ✅ (مخزن على جهازك بس — تقدر تمسحه في أي وقت).'
      : 'الحالة: لم يتم إدخال مفتاح بعد.';
    $('groq-key-input').value = '';
    $('setting-voice').checked = state.settings.voice !== false;
    $('setting-goal').value = state.settings.dailyGoal || 10;
    $('btn-install').hidden = !state.deferredInstall;
  }

  /* ---------------- Wire up ---------------- */
  function init() {
    loadState();

    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { showScreen(b.getAttribute('data-screen')); });
    });
    document.querySelectorAll('#level-segmented .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.level = b.getAttribute('data-level');
        saveState(); renderHome(); renderChatHeader();
      });
    });

    $('btn-start-chat').addEventListener('click', function () {
      var chat = currentChat();
      chat.scenario = state.scenario; chat.level = state.level;
      showScreen('chat');
      renderChatHeader(); renderMessages();
      startGreetingIfNeeded();
      startMinuteTicker();
    });
    $('btn-continue-chat').addEventListener('click', function () {
      showScreen('chat');
      renderChatHeader(); renderMessages();
      startMinuteTicker();
    });
    $('btn-chat-back').addEventListener('click', function () { showScreen('home'); });
    $('btn-new-chat').addEventListener('click', function () {
      if (!window.confirm('تبدأ محادثة جديدة وتمسح المحادثة الحالية للغة دي؟')) return;
      state.chats[state.language] = { scenario: state.scenario, level: state.level, messages: [] };
      saveChats(); renderMessages(); renderHome();
      startGreetingIfNeeded();
    });
    $('btn-goto-settings').addEventListener('click', function () { showScreen('settings'); });

    $('btn-send').addEventListener('click', function () {
      var v = $('chat-input').value;
      $('chat-input').value = '';
      sendUserMessage(v);
    });
    $('chat-input').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        var v = $('chat-input').value;
        $('chat-input').value = '';
        sendUserMessage(v);
      }
    });
    setupVoice();

    $('btn-save-key').addEventListener('click', function () {
      var v = $('groq-key-input').value.trim();
      if (!v) { $('key-status').textContent = 'اكتب المفتاح الأول.'; return; }
      if (v.length < 20) {
        $('key-status').textContent = '⚠️ المفتاح شكله قصير — اتأكد إنك نسخته كامل.';
      }
      state.settings.groqKey = v;
      saveSettings(state.settings);
      $('groq-key-input').value = '';
      renderSettings(); renderChatHeader();
    });
    $('btn-delete-key').addEventListener('click', function () {
      if (!window.confirm('تمسح مفتاح Groq من الجهاز؟')) return;
      state.settings.groqKey = '';
      saveSettings(state.settings);
      renderSettings(); renderChatHeader();
    });
    $('setting-voice').addEventListener('change', function (ev) {
      state.settings.voice = ev.target.checked;
      saveSettings(state.settings);
      if (!state.settings.voice && ('speechSynthesis' in window)) { try { window.speechSynthesis.cancel(); } catch (e) {} }
    });
    $('btn-save-goal').addEventListener('click', function () {
      var v = parseInt($('setting-goal').value, 10);
      if (!v || v < 1) v = 10;
      if (v > 180) v = 180;
      state.settings.dailyGoal = v;
      saveSettings(state.settings);
      renderHome();
    });
    $('btn-reset-progress').addEventListener('click', function () {
      if (!window.confirm('متأكد؟ هيمسح كل تقدّمك ومحادثاتك من الجهاز.')) return;
      state.progress = {};
      state.chats = {};
      saveProgress(state.progress);
      saveChats();
      renderHome(); renderPlan(); renderMessages();
    });

    window.addEventListener('beforeinstallprompt', function (ev) {
      ev.preventDefault();
      state.deferredInstall = ev;
      renderSettings(); renderHome();
    });
    $('btn-install').addEventListener('click', function () {
      if (!state.deferredInstall) return;
      state.deferredInstall.prompt();
      state.deferredInstall = null;
      renderSettings(); renderHome();
    });

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* offline support is best-effort */ });
      });
    }

    renderHome();
    renderChatHeader();
    renderMessages();
    renderSettings();
    showScreen('home');
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }

  /* Test hooks (also usable from the console). */
  if (typeof window !== 'undefined') {
    window.Pingo = {
      LANGUAGES: LANGUAGES, LEVELS: LEVELS, SCENARIOS: SCENARIOS,
      GROQ_MODEL: GROQ_MODEL, GROQ_FALLBACK_MODEL: GROQ_FALLBACK_MODEL,
      buildSystemPrompt: buildSystemPrompt, buildMessages: buildMessages,
      parseTutorReply: parseTutorReply, groqChat: groqChat, groqErrorMessage: groqErrorMessage,
      todayKey: todayKey, computeStreak: computeStreak, weekMinutes: weekMinutes,
      recordMessage: recordMessage, recordCorrection: recordCorrection, addMinutes: addMinutes,
      minutesToday: minutesToday, minutesTodayAll: minutesTodayAll,
      emptyLangStats: emptyLangStats, greetingFor: greetingFor,
      _state: state
    };
  }
})();
