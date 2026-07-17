/** Lightweight romaji post-processor for Japanese answers. */

const ONES = ['', 'ichi', 'ni', 'san', 'yon', 'go', 'roku', 'nana', 'hachi', 'kyuu'];

function yearToRomaji(year) {
  const y = Number(year);
  if (!Number.isFinite(y) || y < 1 || y > 9999) return String(year);
  const sen = Math.floor(y / 1000);
  const hyaku = Math.floor((y % 1000) / 100);
  const juu = Math.floor((y % 100) / 10);
  const ichi = y % 10;
  const parts = [];
  if (sen) {
    if (sen === 1) parts.push('sen');
    else if (sen === 3) parts.push('sanzen');
    else if (sen === 8) parts.push('hassen');
    else parts.push(`${ONES[sen]}sen`);
  }
  if (hyaku) {
    if (hyaku === 1) parts.push('hyaku');
    else if (hyaku === 3) parts.push('sanbyaku');
    else if (hyaku === 6) parts.push('roppyaku');
    else if (hyaku === 8) parts.push('happyaku');
    else {
      parts.push(ONES[hyaku]);
      parts.push('hyaku');
    }
  }
  if (juu) {
    if (juu === 1) parts.push('juu');
    else {
      parts.push(ONES[juu]);
      parts.push('juu');
    }
  }
  if (ichi) parts.push(ONES[ichi]);
  return `${parts.join(' ')} nen`;
}

const MONTH_ROMAJI = [
  '',
  'ichigatsu',
  'nigatsu',
  'sangatsu',
  'shigatsu',
  'gogatsu',
  'rokugatsu',
  'shichigatsu',
  'hachigatsu',
  'kugatsu',
  'juugatsu',
  'juuichigatsu',
  'juunigatsu',
];

const DAY_ROMAJI = [
  '',
  'tsuitachi',
  'futsuka',
  'mikka',
  'yokka',
  'itsuka',
  'muika',
  'nanoka',
  'youka',
  'kokonoka',
  'tooka',
  'juuichinichi',
  'juuninichi',
  'juusannichi',
  'juuyokka',
  'juugonichi',
  'juurokunichi',
  'juushichinichi',
  'juuhachinichi',
  'juukonichi',
  'hatsuka',
  'nijuuichinichi',
  'nijuuninichi',
  'nijuusannichi',
  'nijuuyokka',
  'nijuugonichi',
  'nijuurokunichi',
  'nijuushichinichi',
  'nijuuhachinichi',
  'nijuukonichi',
  'sanjuunichi',
  'sanjuuichinichi',
];

function monthToRomaji(month) {
  const m = Number(month);
  return MONTH_ROMAJI[m] || `${numberToRomaji(m)}gatsu`;
}

function dayToRomaji(day) {
  const d = Number(day);
  if (d >= 1 && d <= 31 && DAY_ROMAJI[d]) return DAY_ROMAJI[d];
  return `${numberToRomaji(d)}nichi`;
}

function numberToRomaji(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return String(n);
  if (num < 10) return ONES[num];
  if (num < 100) {
    const tens = Math.floor(num / 10);
    const ones = num % 10;
    const head = tens === 1 ? 'juu' : `${ONES[tens]}juu`;
    return ones ? `${head}${ONES[ones]}` : head;
  }
  return String(num);
}

/** Convert Arabic numerals in dates to Hepburn phonetic readings. */
export function phoneticizeDatesInRomaji(text) {
  if (!text) return '';
  let out = text;

  out = out.replace(
    /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g,
    (_, y, m, d) => `${yearToRomaji(y)} ${monthToRomaji(m)} ${dayToRomaji(d)}`
  );
  out = out.replace(
    /(\d{4})\s*年\s*(\d{1,2})\s*月/g,
    (_, y, m) => `${yearToRomaji(y)} ${monthToRomaji(m)}`
  );
  out = out.replace(/(\d{4})\s*年/g, (_, y) => yearToRomaji(y));
  out = out.replace(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, (_, m, d) => `${monthToRomaji(m)} ${dayToRomaji(d)}`);
  out = out.replace(/(\d{1,2})\s*月/g, (_, m) => monthToRomaji(m));
  out = out.replace(/(\d{1,2})\s*日/g, (_, d) => dayToRomaji(d));

  out = out.replace(
    /(\d{4})\s*nen\s*(\d{1,2})\s*gatsu\s*(\d{1,2})\s*nichi/gi,
    (_, y, m, d) => `${yearToRomaji(y)} ${monthToRomaji(m)} ${dayToRomaji(d)}`
  );
  out = out.replace(
    /(\d{4})\s*nen\s*(\d{1,2})\s*gatsu/gi,
    (_, y, m) => `${yearToRomaji(y)} ${monthToRomaji(m)}`
  );
  out = out.replace(/(\d{4})\s*nen/gi, (_, y) => yearToRomaji(y));
  out = out.replace(/(\d{1,2})\s*gatsu\s*(\d{1,2})\s*nichi/gi, (_, m, d) => `${monthToRomaji(m)} ${dayToRomaji(d)}`);
  out = out.replace(/(\d{1,2})\s*gatsu/gi, (_, m) => monthToRomaji(m));
  out = out.replace(/(\d{1,2})\s*nichi/gi, (_, d) => dayToRomaji(d));

  return out.replace(/[ \t]+/g, ' ').trim();
}

/** Convert remaining Arabic numerals and Japanese number units to phonetic romaji. */
export function phoneticizeNumbersInRomaji(text) {
  if (!text) return '';
  let out = phoneticizeDatesInRomaji(text);

  out = out.replace(/(\d+)\s*万/g, (_, n) => `${numberToRomaji(n)} man`);
  out = out.replace(/(\d+)\s*億/g, (_, n) => `${numberToRomaji(n)} oku`);
  out = out.replace(/(\d+(?:\.\d+)?)\s*%/g, (_, n) => {
    const [whole, frac] = String(n).split('.');
    const head = numberToRomaji(whole);
    return frac ? `${head} ten ${numberToRomaji(frac)} pacento` : `${head} pacento`;
  });
  out = out.replace(/\b(\d{1,3}(?:,\d{3})+|\d+)\b/g, (match) => numberToRomaji(match.replace(/,/g, '')));

  return out;
}

function phoneticizeRomajiLine(line) {
  let out = phoneticizeNumbersInRomaji(line);
  if (containsCjk(out)) out = stripCjkFromText(out);
  return out.replace(/[ \t]+/g, ' ').trim();
}

const HIRAGANA =
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん' +
  'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉゃゅょっゔー';

const KATAKANA =
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン' +
  'ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポァィゥェォャュョッヴー';

const ROMAJI = [
  'a', 'i', 'u', 'e', 'o', 'ka', 'ki', 'ku', 'ke', 'ko', 'sa', 'shi', 'su', 'se', 'so',
  'ta', 'chi', 'tsu', 'te', 'to', 'na', 'ni', 'nu', 'ne', 'no', 'ha', 'hi', 'fu', 'he', 'ho',
  'ma', 'mi', 'mu', 'me', 'mo', 'ya', 'yu', 'yo', 'ra', 'ri', 'ru', 're', 'ro', 'wa', 'wo', 'n',
  'ga', 'gi', 'gu', 'ge', 'go', 'za', 'ji', 'zu', 'ze', 'zo', 'da', 'ji', 'zu', 'de', 'do',
  'ba', 'bi', 'bu', 'be', 'bo', 'pa', 'pi', 'pu', 'pe', 'po',
  'a', 'i', 'u', 'e', 'o', 'ya', 'yu', 'yo', 'tsu', 'vu', '',
  'a', 'i', 'u', 'e', 'o', 'ka', 'ki', 'ku', 'ke', 'ko', 'sa', 'shi', 'su', 'se', 'so',
  'ta', 'chi', 'tsu', 'te', 'to', 'na', 'ni', 'nu', 'ne', 'no', 'ha', 'hi', 'fu', 'he', 'ho',
  'ma', 'mi', 'mu', 'me', 'mo', 'ya', 'yu', 'yo', 'ra', 'ri', 'ru', 're', 'ro', 'wa', 'wo', 'n',
  'ga', 'gi', 'gu', 'ge', 'go', 'za', 'ji', 'zu', 'ze', 'zo', 'da', 'ji', 'zu', 'de', 'do',
  'ba', 'bi', 'bu', 'be', 'bo', 'pa', 'pi', 'pu', 'pe', 'po',
  'a', 'i', 'u', 'e', 'o', 'ya', 'yu', 'yo', 'tsu', 'vu', '',
];

const KANA_MAP = new Map();
for (let i = 0; i < HIRAGANA.length; i++) {
  if (HIRAGANA[i] && ROMAJI[i]) KANA_MAP.set(HIRAGANA[i], ROMAJI[i]);
  if (KATAKANA[i] && ROMAJI[i]) KANA_MAP.set(KATAKANA[i], ROMAJI[i]);
}

function kanaToRomaji(text) {
  let out = '';
  for (const ch of text) {
    if (KANA_MAP.has(ch)) {
      out += KANA_MAP.get(ch);
    } else if (ch === 'ー') {
      out += out.slice(-1).match(/[aeiou]/) ? out.slice(-1) : '';
    } else {
      out += ch;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;
const MARKER_RE = /【\s*(Q[_\-\s]?EN|JA|ROMAJI|EN|日本語|ローマ字)\s*】/gi;
const SECTION_MARKER_RE = /【\s*(Q[_\-\s]?EN|JA|ROMAJI|EN)\s*】/gi;
const GLOSS_PAREN_RE = /[（(][^）)]*[A-Za-z]{2,}[^）)]*[）)]/g;
const ENGLISH_LINE_RE = /^[^\u3040-\u30ff\u4e00-\u9fff]*[A-Za-z]{4,}[^\u3040-\u30ff\u4e00-\u9fff]*$/;
const LABEL_LINE_RE = /^(translation|english|meaning|訳|意味|訳語)[:：]/i;

export function containsCjk(text) {
  return CJK_CHAR_RE.test(text || '');
}

function stripCjkFromText(text) {
  return (text || '')
    .replace(CJK_CHAR_RE, '')
    .replace(MARKER_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripGlossesFromJapanese(ja) {
  let text = (ja || '').replace(MARKER_RE, '').trim();
  const lines = text.split(/\n/).map((line) => {
    let cleaned = line
      .replace(GLOSS_PAREN_RE, '')
      .replace(/\s*[—–-]\s*[A-Za-z].*$/, '')
      .replace(/\s*\([^)]*[A-Za-z]{3,}[^)]*\)/g, ' ')
      .replace(/\s+$/g, '')
      .trim();
    return cleaned;
  });

  return lines
    .filter((line) => {
      if (!line) return false;
      if (LABEL_LINE_RE.test(line)) return false;
      if (ENGLISH_LINE_RE.test(line)) return false;
      return /[\u3040-\u30ff\u4e00-\u9fff]/.test(line);
    })
    .join('\n')
    .trim();
}

function sanitizeRomajiText(romaji) {
  let text = (romaji || '').replace(MARKER_RE, '').trim();
  if (!text) return '';

  const lines = text.split(/\n/);
  const cleanedLines = lines
    .map((line) => {
      let cleaned = line
        .replace(GLOSS_PAREN_RE, '')
        .replace(/\s*\([^)]*[A-Za-z]{4,}[^)]*\)/g, '')
        .trim();
      if (LABEL_LINE_RE.test(cleaned)) return '';
      if (/\b(the|and|meaning|translation|english|because|which|that|this)\b/i.test(cleaned)) return '';
      return cleaned;
    })
    .filter(Boolean)
    .map(phoneticizeRomajiLine)
    .filter(Boolean);

  return cleanedLines.join('\n\n');
}

/**
 * Parse a (possibly partial) sectioned answer into
 * { qEn, ja, romaji, en }. Unknown / absent sections are ''.
 * Sections stream in order: 【Q_EN】→【JA】→【ROMAJI】→【EN】.
 */
export function parseAnswerSections(raw) {
  const sections = { qEn: '', ja: '', romaji: '', en: '' };
  const text = (raw || '').trim();
  if (!text) return sections;

  const re = new RegExp(SECTION_MARKER_RE.source, 'gi');
  const found = [];
  let match;
  while ((match = re.exec(text))) {
    found.push({
      key: match[1].toUpperCase().replace(/[^A-Z]/g, ''),
      end: re.lastIndex,
      start: match.index,
    });
  }
  for (let i = 0; i < found.length; i++) {
    const body = text
      .slice(found[i].end, i + 1 < found.length ? found[i + 1].start : text.length)
      .trim();
    if (found[i].key === 'QEN') sections.qEn = body;
    else if (found[i].key === 'JA') sections.ja = body;
    else if (found[i].key === 'ROMAJI') sections.romaji = body;
    else if (found[i].key === 'EN') sections.en = body;
  }
  return sections;
}

export function extractStreamingRomaji(partial) {
  if (!partial) return '';
  const marker = String(partial).match(/【ROMAJI】\s*([\s\S]*?)(?=【\s*EN\s*】|$)/i);
  if (marker) return sanitizeRomajiText(marker[1]);
  if (!containsCjk(partial) && !/【/.test(partial) && /[a-zA-ZāīūēōĀĪŪĒŌ]/.test(partial)) {
    return sanitizeRomajiText(partial);
  }
  return '';
}

export function extractRomajiForDisplay(raw, romaji = '') {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text && !containsCjk(text) && !/【/.test(text) && /[a-zA-ZāīūēōĀĪŪĒŌ]/.test(text)) {
    return sanitizeRomajiText(text);
  }
  if (typeof raw === 'string' && /【\s*(JA|ROMAJI)/i.test(raw)) {
    const parsed = parseJapaneseAnswer(raw);
    const display = sanitizeRomajiText(parsed.romaji);
    if (display) return display;
  }
  const { romaji: prepared } = prepareJapaneseDisplay(
    typeof raw === 'string' && !romaji ? raw : raw,
    romaji
  );
  let display = sanitizeRomajiText(prepared);
  if (!display && typeof raw === 'string') {
    display = sanitizeRomajiText(parseJapaneseAnswer(raw).romaji);
  }
  return display;
}

export function sanitizeJapaneseText(ja) {
  return stripGlossesFromJapanese(ja);
}

export function prepareJapaneseDisplay(rawOrJa, romaji = '') {
  let ja = rawOrJa;
  let roma = romaji;
  if (typeof rawOrJa === 'string' && !romaji && /【\s*(JA|ROMAJI)/i.test(rawOrJa)) {
    const parsed = parseJapaneseAnswer(rawOrJa);
    ja = parsed.ja;
    roma = parsed.romaji;
  }
  ja = stripGlossesFromJapanese(ja);
  roma = sanitizeRomajiText(roma);
  const ensured = ensureRomaji(ja, roma);
  return {
    ja: ensured.ja,
    romaji: sanitizeRomajiText(ensured.romaji),
  };
}

export function parseJapaneseAnswer(raw) {
  const text = (raw || '').trim();
  if (!text) return { ja: '', romaji: '' };

  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed.ja) {
        return {
          ja: String(parsed.ja).trim(),
          romaji: String(parsed.romaji || '').trim(),
        };
      }
    }
  } catch {
    // fall through
  }

  const markerJa = text.match(/【JA】\s*([\s\S]*?)(?=【ROMAJI】|【\s*EN\s*】|$)/i);
  const markerRomaji = text.match(/【ROMAJI】\s*([\s\S]*?)(?=【\s*EN\s*】|$)/i);
  if (markerJa) {
    return {
      ja: markerJa[1].trim(),
      romaji: markerRomaji ? markerRomaji[1].trim() : '',
    };
  }

  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2 && /^[\(（]?romaji/i.test(lines[1])) {
    return {
      ja: lines[0],
      romaji: lines.slice(1).join(' ').replace(/^[\(（]?romaji[\)）]?:?\s*/i, ''),
    };
  }

  return { ja: text, romaji: '' };
}

export function ensureRomaji(ja, romaji) {
  const cleanJa = sanitizeJapaneseText((ja || '').trim());
  let cleanRomaji = sanitizeRomajiText((romaji || '').trim());
  if (!cleanJa) return { ja: '', romaji: '' };
  if (!cleanRomaji && cleanJa && !containsCjk(cleanJa)) {
    cleanRomaji = kanaToRomaji(cleanJa);
  }
  cleanRomaji = phoneticizeDatesInRomaji(cleanRomaji);
  if (containsCjk(cleanRomaji)) cleanRomaji = stripCjkFromText(cleanRomaji);
  return { ja: cleanJa, romaji: cleanRomaji };
}

export function formatJapaneseAnswer(ja, romaji, _showRomaji = true) {
  const display = extractRomajiForDisplay(ja, romaji);
  if (display) return display;
  const { ja: j, romaji: r } = prepareJapaneseDisplay(ja, romaji);
  return r || j;
}
