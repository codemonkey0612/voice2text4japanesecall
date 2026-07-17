let audioContext = null;
let mediaStream = null;
let processor = null;
let source = null;
let chunkBuffer = [];
let chunkTimer = null;
let processingQueue = [];
let activeTranscriptions = 0;
const CHUNK_DURATION_MS = 2000;
const MAX_CONCURRENT_STT = 2;
const SAMPLE_RATE = 16000;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== 'offscreen') return false;

  switch (message.type) {
    case 'OFFSCREEN_START_TAB_CAPTURE':
      startTabCapture(message.streamId)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case 'OFFSCREEN_STOP_TAB_CAPTURE':
      stopTabCapture();
      sendResponse({ ok: true });
      return false;

    default:
      return false;
  }
});

async function startTabCapture(streamId) {
  stopTabCapture();

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
  source = audioContext.createMediaStreamSource(mediaStream);
  processor = audioContext.createScriptProcessor(4096, 1, 1);

  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    chunkBuffer.push(new Float32Array(input));
  };

  source.connect(processor);
  processor.connect(audioContext.destination);

  chunkTimer = setInterval(enqueueAudioChunk, CHUNK_DURATION_MS);
}

function stopTabCapture() {
  if (chunkTimer) {
    clearInterval(chunkTimer);
    chunkTimer = null;
  }

  if (processor) {
    processor.disconnect();
    processor = null;
  }
  if (source) {
    source.disconnect();
    source = null;
  }
  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  chunkBuffer = [];
  processingQueue = [];
  activeTranscriptions = 0;
}

function enqueueAudioChunk() {
  if (chunkBuffer.length === 0) return;

  const buffers = chunkBuffer.splice(0);
  const totalLength = buffers.reduce((sum, b) => sum + b.length, 0);
  if (totalLength < SAMPLE_RATE * 0.4) return;

  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const buf of buffers) {
    merged.set(buf, offset);
    offset += buf.length;
  }

  processingQueue.push(merged);
  drainTranscriptionQueue();
}

function drainTranscriptionQueue() {
  while (activeTranscriptions < MAX_CONCURRENT_STT && processingQueue.length > 0) {
    const audio = processingQueue.shift();
    activeTranscriptions += 1;
    transcribeAndPublish(audio)
      .catch((err) => console.error('Transcription error:', err))
      .finally(() => {
        activeTranscriptions -= 1;
        drainTranscriptionQueue();
      });
  }
}

async function transcribeAndPublish(float32Array) {
  const text = await transcribeAudio(float32Array);
  if (text?.trim()) {
    chrome.runtime.sendMessage({
      type: 'TRANSCRIPT_FROM_OFFSCREEN',
      speakerName: 'Other',
      text: text.trim(),
      isFinal: true,
      timestamp: Date.now(),
    });
  }
}

function selectSttModel(language) {
  if (String(language || '').toLowerCase().startsWith('ja')) {
    return 'latest_short';
  }
  return 'latest_short';
}

async function transcribeAudio(float32Array) {
  const settings = await chrome.storage.sync.get(['sttProvider', 'language', 'meetingLocale']);
  const language = settings.language || settings.meetingLocale || 'en-US';

  let googleApiKey = '';
  try {
    const local = await chrome.storage.local.get(['googleSttKey']);
    googleApiKey = (local.googleSttKey || '').trim();
  } catch {
    // storage unavailable
  }
  if (!googleApiKey) {
    try {
      const secretsRes = await fetch(chrome.runtime.getURL('src/data/secrets.json'));
      if (secretsRes.ok) {
        const secrets = await secretsRes.json();
        googleApiKey = secrets.googleApiKey || '';
      }
    } catch {
      // no bundled secrets
    }
  }

  if (googleApiKey) {
    return transcribeWithGoogle(float32Array, googleApiKey, language);
  }

  return '';
}

function float32ToWav(float32Array, sampleRate) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataLength = float32Array.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < float32Array.length; i++) {
    const sample = Math.max(-1, Math.min(1, float32Array[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

async function transcribeWithGoogle(float32Array, apiKey, language) {
  const wavBlob = float32ToWav(float32Array, SAMPLE_RATE);
  const base64 = await blobToBase64(wavBlob);

  const response = await fetch(
    `https://speech.googleapis.com/v1/speech:recognize?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: {
          encoding: 'LINEAR16',
          sampleRateHertz: SAMPLE_RATE,
          languageCode: language,
          enableAutomaticPunctuation: true,
          model: selectSttModel(language),
        },
        audio: { content: base64.split(',')[1] },
      }),
    }
  );

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error?.message || 'Google STT request failed');
  }

  const data = await response.json();
  return data.results?.map((r) => r.alternatives?.[0]?.transcript).join(' ') || '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
