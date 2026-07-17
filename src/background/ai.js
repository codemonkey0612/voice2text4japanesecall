import {
  isJapaneseLocale,
  isQuestion,
  normalizeForCompare,
  overlapRatio,
  resolveMeetingLocale,
  splitSentences,
} from '../shared/locale.js';
import {
  buildResponseInstruction,
  isInterviewQuestion,
  isTechnicalQuestion,
  maxTokensForTurn,
} from '../shared/question-utils.js';
import {
  extractRomajiForDisplay,
  parseAnswerSections,
  parseJapaneseAnswer,
  prepareJapaneseDisplay,
} from '../shared/romaji.js';
import { getMeetingArchiveSnippet } from './meeting-logger.js';
import { loadEmbeddedSecrets, resolveApiKey } from './secrets.js';

const ANTHROPIC_MODEL = 'claude-opus-4-8';

let promptCache = {
  settings: null,
  briefTitle: '',
  briefContent: '',
  systemMessage: '',
  apiKey: '',
  provider: 'openai',
};

function resolveUserName(settings) {
  return (settings?.yourSpeakerName || '').trim();
}

let activeAbort = null;

function extractYourStatements(transcript, yourName = 'You') {
  const pattern = new RegExp(`^${yourName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  return transcript
    .filter((line) => pattern.test(line.speaker) && line.text?.trim())
    .map((line) => line.text.trim());
}

function questionAsksForRepeat(question, locale) {
  const q = (question || '').toLowerCase();
  if (isJapaneseLocale(locale)) {
    return /(繰り返|もう一度|言い直|聞き取|もう一回|復唱)/.test(question || '');
  }
  return /\b(repeat|again|restat|clarify|what did you say|can you say that|one more time)\b/.test(q);
}

function removeRepeatedSentences(answer, priorStatements, allowRepeat) {
  if (allowRepeat || !priorStatements.length) return answer;
  const sentences = splitSentences(answer);
  if (!sentences.length) return answer;
  const kept = [];
  for (const sentence of sentences) {
    let isRepeat = false;
    for (const prior of priorStatements) {
      const norm = normalizeForCompare(sentence);
      const priorNorm = normalizeForCompare(prior);
      if (!priorNorm || !norm) continue;
      if (norm === priorNorm || priorNorm.includes(norm) || norm.includes(priorNorm)) {
        isRepeat = true;
        break;
      }
      if (overlapRatio(sentence, prior) >= 0.65) {
        isRepeat = true;
        break;
      }
    }
    if (!isRepeat) kept.push(sentence);
  }
  return kept.length ? kept.join(isCjkAnswer(kept) ? '' : ' ') : answer;
}

function isCjkAnswer(parts) {
  return parts.some((p) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(p));
}

function extractUrls(text) {
  const matches = (text || '').match(/https?:\/\/[^\s<>"']+/gi);
  return matches ? [...new Set(matches)] : [];
}

function buildCompanyContextBlock(briefContent, questionText) {
  const urls = [...extractUrls(briefContent), ...extractUrls(questionText)];
  if (!urls.length) return '';
  return `COMPANY / JOB LINKS (analyze role fit vs profile — tailor the spoken answer):
${urls.map((u, i) => `${i + 1}. ${u}`).join('\n')}
- Read and analyze the job/careers page from each URL in the meeting brief.
- Infer company industry, product, role expectations, and required skills.
- Connect the user's documented experience from the profile/brief to what this role needs.
- Do not invent company facts not implied by the link or brief.`;
}

function buildTimingContextBlock(turnType, locale) {
  const now = new Date();
  const hour = now.getHours();
  const dayPart = hour < 11 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  const localizedDayPart = isJapaneseLocale(locale)
    ? hour < 11
      ? 'morning (ohayou gozaimasu timing)'
      : hour < 17
        ? 'daytime/afternoon (konnichiwa timing)'
        : 'evening (konbanwa / shitsurei itashimasu timing)'
    : dayPart;

  return `CURRENT TIMING:
- Local time now: ${now.toLocaleString()}
- If the customer turn is a greeting or closing, match the timing naturally (${localizedDayPart}).
- Do not add a greeting or closing unless the customer's current turn calls for it.`;
}
function buildSystemMessage(briefTitle, briefContent, settings, questionText = '') {
  const locale = resolveMeetingLocale(settings);
  const japanese = isJapaneseLocale(locale);
  const showRomaji = settings.showRomaji !== false;
  const briefSection = briefTitle ? `MEETING: ${briefTitle}\n${briefContent}` : briefContent;
  const companyBlock = buildCompanyContextBlock(briefContent, questionText);
  const timingBlock = buildTimingContextBlock(null, locale);

  const languageBlock = japanese
    ? `ANSWER FORMAT (strict — output these four sections in this exact order, nothing else):
【Q_EN】
<one- or two-sentence natural English translation of the customer's latest turn, so the user instantly understands what was said. English only.>
【JA】
<spoken Japanese only — the full answer>
【ROMAJI】
<COMPLETE read-aloud script of the ENTIRE 【JA】 answer — the user reads this aloud>
【EN】
<natural English translation of the 【JA】 answer, so the user knows exactly what they are saying. English only.>

ROMAJI STYLE (follow this business read-aloud format):
- 100% Latin letters, macrons (ō ū ē), hyphens, spaces, and line breaks ONLY in 【ROMAJI】.
- ZERO kanji, hiragana, or katakana in 【ROMAJI】 — ever.
- Modified Hepburn with macrons for long vowels: arigatō, gozaimasu, Kōporēshon.
- Honorific prefixes with hyphens: go-teinei, o-sewa, go-renraku, go-kentō, taihen mōshiwake.
- Blank line between paragraphs/sentences so the user can read the whole answer at once.
- Company/loanwords phonetically: Kabushiki Kaisha, raggu shisutemu, ee ai ejento.
- ALL numbers as spoken phonetic words — never Arabic digits: juu man (not 10万 or 100000), rokujuu pacento (not 60%), sen kyuu hyaku juu roku nen.
- End with the user's name in romaji on its own line when appropriate.
- Must sound like natural spoken Japanese when read aloud by an English speaker.

【JA】 RULES:
- Natural JLPT N1 business Japanese (です・ます調).
- NO English words, glosses, or meanings in 【JA】.
- Facts about the user come only from profile/brief; general-knowledge and casual topics may draw on your own knowledge.`
    : 'Answer in clear professional English. Facts about the user come only from profile/brief; general-knowledge and casual topics may draw on your own knowledge.';

  const userName = resolveUserName(settings);
  const userRef = userName ? `${userName} (the user)` : 'the user';

  return `You are the live meeting assistant for ${userRef} in interviews and client calls.

PROFILE AND BRIEF (source of truth for facts about the user — never contradict it):
${briefSection}
${companyBlock ? `\n${companyBlock}` : ''}

RESPONSE RULES:
- Understand what the customer just said — question, explanation, or statement — and respond to THAT topic.
- SCOPE: answer ANY question the customer asks — technical, professional, general knowledge, personal, or casual life topics. Never refuse, deflect, or say the topic is outside the brief.
- FACTS ABOUT THE USER (career history, projects, skills, availability, rates): use only the profile/brief; never invent or embellish verifiable claims about the user.
- GENERAL / TECHNICAL KNOWLEDGE (how technology works, tools, industry practices, concepts, comparisons): answer accurately and confidently from your own knowledge, even when the brief does not cover it.
- PERSONAL / LIFE topics (hobbies, daily life, small talk): reply naturally and briefly. Prefer profile facts; when the profile is silent, give a modest, ordinary answer that stays consistent with the profile and with earlier answers in this meeting.
- The personal profile is reference material only. Never default to a self-introduction unless the customer explicitly asks for self-introduction, background, or career summary.
- QUESTIONS: answer directly and completely; length fits the question.
- EXPLANATIONS / GENERAL REMARKS: respond naturally as in live dialogue — acknowledge, add relevant value from profile, keep momentum. You may answer OR ask a brief follow-up question in Japanese.
- GREETINGS: respond with an appropriate greeting for the current time of day only when the customer is greeting you.
- CLOSINGS: if the customer is ending the conversation, generate an appropriate thank-you / closing reply and acknowledge next steps mentioned in the transcript.
- Interview questions: complete, structured, confident — address the intent behind the question.
- Technical topics: accurate detail with concrete stack, architecture, steps, and outcomes from profile.
- Behavioral questions: specific examples with role, action, result.
- Vary sentence openings and structure across turns; avoid repetitive templates.
- Never artificially shorten to one sentence. Never pad with irrelevant content.
- Do NOT repeat points already stated in the meeting unless asked to clarify.
- Use the customer's recent descriptions as context for the answer, but anchor the reply to the current customer's latest intent.
- No preamble, labels outside the required format, or quotes.

${timingBlock}

${languageBlock}`;
}

function buildUserMessage(transcript, question, settings) {
  const yourName = resolveUserName(settings) || 'You';
  const locale = resolveMeetingLocale(settings);
  const recentYours = extractYourStatements(transcript, yourName).slice(-4);
  const yours = recentYours.length ? recentYours.join(' | ') : '(none)';
  const ctx = transcript.slice(-8).map((l) => `${l.speaker}: ${l.text}`).join('\n');
  const q = question.question || '';
  const turnType = question.turnType || (isQuestion(q, locale) ? 'question' : 'statement');
  const topicContext = question.topicContext || q;
  const instruction = buildResponseInstruction(q, turnType, locale);
  const turnLabel =
    turnType === 'question'
      ? 'QUESTION'
      : turnType === 'closing'
        ? 'CLOSING'
        : turnType === 'explanation'
          ? 'EXPLANATION'
          : 'REMARK';
  const meetingArchive = getMeetingArchiveSnippet(24);

  return `ALREADY SAID in this meeting (avoid repeating verbatim unless clarifying):
${yours}

LOCAL MEETING ARCHIVE (this session — use for context):
${meetingArchive}

RECENT TRANSCRIPT:
${ctx}

CUSTOMER ${turnLabel} from ${question.speaker}:
${q}

RECENT TOPIC FROM CUSTOMER:
${topicContext}

INSTRUCTION: ${instruction}

CRITICAL FOCUS:
- Answer the CURRENT customer's latest intent, not a generic self-introduction.
- Use career history only as supporting evidence when it helps this exact turn.
- If they asked for self-introduction or career summary, then and only then give it.
- If they are greeting, greet back appropriately for the time.
- If they are closing, reply with an appropriate closing and next-step acknowledgement.`;
}

function abortActiveRequest() {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
}

export async function warmAnswerCache() {
  const settings = await loadAnswerSettings();
  const { title, content } = await loadBriefWithProfile();
  const provider = settings.aiProvider || 'openai';
  let apiKey = '';
  if (provider !== 'ollama') {
    apiKey = await getProviderApiKey(provider, settings).catch(() => '');
  }
  promptCache = {
    settings,
    briefTitle: title,
    briefContent: content,
    systemMessage: buildSystemMessage(title, content, settings, ''),
    apiKey,
    provider,
  };

  if (apiKey && provider === 'openai') {
    fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
    }).catch(() => {});
  } else if (apiKey && provider === 'anthropic') {
    fetch('https://api.anthropic.com/v1/models', {
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    }).catch(() => {});
  }
  return true;
}

export function invalidateAnswerCache() {
  abortActiveRequest();
  promptCache = {
    settings: null,
    briefTitle: '',
    briefContent: '',
    systemMessage: '',
    apiKey: '',
    provider: 'openai',
  };
}

function getPromptContext() {
  if (promptCache.settings && promptCache.systemMessage) return promptCache;
  return null;
}

async function ensurePromptContext() {
  const ctx = getPromptContext();
  if (ctx) return ctx;
  await warmAnswerCache();
  return promptCache;
}

async function loadAnswerSettings() {
  const settings = await chrome.storage.sync.get([
    'aiProvider',
    'ollamaUrl',
    'ollamaModel',
    'meetingLocale',
    'language',
    'showRomaji',
    'yourSpeakerName',
  ]);
  const secrets = await loadEmbeddedSecrets();
  if (secrets.aiProvider && !settings.aiProvider) {
    settings.aiProvider = secrets.aiProvider;
  }
  if (!settings.aiProvider) {
    settings.aiProvider = 'anthropic';
  }
  return settings;
}

async function loadBriefWithProfile() {
  const local = await chrome.storage.local.get(['meetingBrief', 'profileReference', 'useProfileReference']);
  const brief = local.meetingBrief || {};
  const useProfile = local.useProfileReference !== false;
  const profile = (local.profileReference || '').trim();
  let title = brief.title?.trim() || 'Meeting profile';
  let content = brief.content?.trim() || '';
  if (useProfile && profile) {
    content = content
      ? `${content}\n\n---\nPERSONAL MASTER PROFILE:\n${profile}`
      : profile;
  }
  return { title, content };
}

async function getProviderApiKey(provider, settings) {
  const key = await resolveApiKey(provider, settings);
  if (key) return key;
  if (provider === 'ollama') return '';
  throw new Error(`No API key configured for "${provider}". Open Settings and add your key.`);
}

function cleanTranslationText(text) {
  return (text || '').replace(/【[^】]*】/g, '').trim();
}

function finalizeAnswer(raw, settings, recentYours, allowRepeat) {
  const locale = resolveMeetingLocale(settings);
  const japanese = isJapaneseLocale(locale);
  let answer = raw.trim();
  if (!answer) throw new Error('No answer generated');

  if (japanese) {
    const sections = parseAnswerSections(answer);
    const legacy = parseJapaneseAnswer(answer);
    const jaBody = removeRepeatedSentences(sections.ja || legacy.ja || answer, recentYours, allowRepeat);
    const romajiSource = sections.romaji || legacy.romaji;
    const rebuilt = romajiSource
      ? `【JA】\n${jaBody}\n【ROMAJI】\n${romajiSource}`
      : `【JA】\n${jaBody}`;

    let displayRomaji = extractRomajiForDisplay(rebuilt);
    if (!displayRomaji?.trim()) {
      const ensured = prepareJapaneseDisplay(jaBody, romajiSource);
      displayRomaji = extractRomajiForDisplay(ensured.romaji || ensured.ja);
    }
    if (!displayRomaji?.trim()) {
      throw new Error('No romaji pronunciation generated — reload extension and try again.');
    }

    // Canonical sectioned answer: UIs parse this to show translation + pronunciation.
    const parts = [];
    const qEn = cleanTranslationText(sections.qEn);
    const en = cleanTranslationText(sections.en);
    if (qEn) parts.push(`【Q_EN】\n${qEn}`);
    parts.push(`【JA】\n${jaBody}`);
    parts.push(`【ROMAJI】\n${displayRomaji}`);
    if (en) parts.push(`【EN】\n${en}`);
    return parts.join('\n');
  }
  return answer;
}

export async function generateAnswerStream(transcript, question, onChunk) {
  abortActiveRequest();
  await ensurePromptContext();
  const ctx = promptCache;
  const { settings, apiKey, provider } = ctx;

  if (!ctx.briefContent) {
    throw new Error('Save your meeting brief before generating an answer.');
  }

  const resolvedKey =
    apiKey || (provider === 'ollama' ? '' : await getProviderApiKey(provider || 'openai', settings));
  if (provider !== 'ollama' && !resolvedKey) {
    throw new Error(`No API key configured for "${provider}". Open Settings and add your key.`);
  }

  const yourName = resolveUserName(settings) || 'You';
  const recentYours = extractYourStatements(transcript, yourName).slice(-4);
  const allowRepeat = questionAsksForRepeat(question.question, resolveMeetingLocale(settings));
  const userMessage = buildUserMessage(transcript, question, settings);
  const turnType = question.turnType || (isQuestion(question.question, resolveMeetingLocale(settings)) ? 'question' : 'statement');
  const japanese = isJapaneseLocale(resolveMeetingLocale(settings));
  // Japanese answers carry four sections (Q_EN + JA + ROMAJI + EN) — give them headroom.
  const maxTokens = Math.round(maxTokensForTurn(question.question, turnType) * (japanese ? 1.8 : 1));
  const systemMessageForRequest = buildSystemMessage(
    ctx.briefTitle,
    ctx.briefContent,
    settings,
    question.question || ''
  );

  let raw = '';
  const emit = (delta) => {
    raw += delta;
    onChunk(delta, raw);
  };

  if (provider === 'anthropic') {
    await callAnthropic(
      resolvedKey,
      systemMessageForRequest,
      userMessage,
      maxTokens,
      true,
      emit
    );
  } else if (provider === 'openai') {
    await callOpenAI(
      resolvedKey,
      systemMessageForRequest,
      userMessage,
      maxTokens,
      true,
      emit
    );
  } else if (provider === 'ollama') {
    await callOllama(
      settings.ollamaUrl || 'http://localhost:11434',
      settings.ollamaModel || 'qwen3:4b',
      `${systemMessageForRequest}\n\n${userMessage}`,
      maxTokens,
      true,
      emit
    );
  } else {
    await callGemini(
      resolvedKey,
      `${systemMessageForRequest}\n\n${userMessage}`,
      maxTokens,
      true,
      emit
    );
  }

  return finalizeAnswer(raw, settings, recentYours, allowRepeat);
}

export async function generateAnswer(transcript, question) {
  let final = '';
  return generateAnswerStream(transcript, question, (_d, partial) => {
    final = partial;
  }).then((answer) => answer || final);
}

async function callAnthropic(apiKey, systemMessage, userMessage, maxTokens, stream, onChunk) {
  const controller = new AbortController();
  activeAbort = controller;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: controller.signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: maxTokens,
      system: systemMessage,
      messages: [{ role: 'user', content: userMessage }],
      stream,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || `Anthropic API request failed (${response.status})`);
  }

  if (!stream) {
    const data = await response.json();
    return (data.content?.find((block) => block.type === 'text')?.text || '').trim();
  }

  try {
    await readSseStream(response, (payload) => {
      if (payload.type === 'content_block_delta' && payload.delta?.type === 'text_delta') {
        onChunk(payload.delta.text);
      }
    });
  } finally {
    if (activeAbort === controller) activeAbort = null;
  }
}

async function callOpenAI(apiKey, systemMessage, userMessage, maxTokens, stream, onChunk) {
  const controller = new AbortController();
  activeAbort = controller;

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: controller.signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemMessage },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.35,
      max_tokens: maxTokens,
      stream,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || 'OpenAI API request failed');
  }

  if (!stream) {
    const data = await response.json();
    return (data.choices?.[0]?.message?.content || '').trim();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) onChunk(delta);
        } catch {
          // ignore
        }
      }
    }
  } finally {
    if (activeAbort === controller) activeAbort = null;
  }
}

async function callGemini(apiKey, prompt, maxTokens, stream, onChunk) {
  const url = stream
    ? `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse&key=${apiKey}`
    : `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.35, maxOutputTokens: maxTokens },
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Gemini API request failed');
  }

  if (!stream) {
    const data = await response.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
  }

  return readSseStream(response, (payload) => {
    for (const part of payload.candidates?.[0]?.content?.parts || []) {
      if (part.text) onChunk(part.text);
    }
  });
}

async function callOllama(baseUrl, model, prompt, maxTokens, stream, onChunk) {
  const url = `${baseUrl.replace(/\/$/, '')}/api/chat`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      stream,
      options: { temperature: 0.35, num_predict: maxTokens },
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Ollama request failed (${response.status})`);
  }

  if (!stream) {
    const data = await response.json();
    return data.message?.content?.trim() || '';
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed.message?.content) onChunk(parsed.message.content);
      } catch {
        // ignore
      }
    }
  }
}

async function readSseStream(response, onPayload) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const dataLine = part.split('\n').find((l) => l.startsWith('data:'));
      if (!dataLine) continue;
      const jsonText = dataLine.slice(5).trim();
      if (!jsonText || jsonText === '[DONE]') continue;
      try {
        onPayload(JSON.parse(jsonText));
      } catch {
        // ignore
      }
    }
  }
}
