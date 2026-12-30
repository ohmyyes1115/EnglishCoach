// Layer 0 data: list prices used for the cost estimates (see cost.js).
// This is the only place a price is written down. When a provider changes a price, edit it here and
// move PRICES_AS_OF forward; the app warns the user when this table gets old. A price can also be
// corrected on the device itself in the AI settings window, without touching this file.

// The day these prices were last checked against the providers' pricing pages
export const PRICES_AS_OF = '2026-11-26';

// Rough exchange rate for the NT$ amounts (also used by the GPT-Live call-cost display)
export const USD_TO_TWD_DEFAULT = 32.5;

// Text models: US dollars per 1M tokens (input, output), standard pay-as-you-go rates as published on the
// OpenAI and Google pricing pages on 2026-11-25. A model that is not listed gets token counts only.
// Rows with several entries change price on the given date.
// free: Google offers a free tier for the model, inside which nothing is charged.
export const MODEL_PRICES = {
  'gpt-6.2-astra': [{ in: 8, out: 40 }],
  'gpt-6.2-sol': [{ in: 2, out: 10 }],
  'gpt-6.1-sol': [{ in: 2, out: 10 }],
  'gpt-6-astra': [{ in: 10, out: 50 }],
  'gpt-6-sol': [{ in: 2, out: 10 }],
  'gpt-5.5': [{ in: 5, out: 30 }],
  'gpt-5.4': [{ in: 2.5, out: 15 }],
  'gpt-5.4-mini': [{ in: 0.75, out: 4.5 }],
  'gpt-5.2': [{ in: 1.75, out: 14 }],
  'gpt-5.1': [{ in: 1.25, out: 10 }],
  'gpt-5': [{ in: 1.25, out: 10 }],
  'gpt-5-mini': [{ in: 0.25, out: 2 }],
  'gpt-4.1': [{ in: 2, out: 8 }],
  'gpt-4.1-mini': [{ in: 0.4, out: 1.6 }],
  'gpt-4o': [{ in: 2.5, out: 10 }],
  'gpt-4o-mini': [{ in: 0.15, out: 0.6 }],
  'gemini-4-carbon': [{ in: 2, out: 10 }, { from: '2026-12-01', in: 4, out: 20 }],
  'gemini-4-neon': [{ in: 3, out: 15 }],
  'gemini-4-argon': [{ in: 2, out: 10 }, { from: '2026-12-01', in: 4, out: 20 }],
  'gemini-4-hydrogen': [{ in: 1.5, out: 7.5, free: true }],
  'gemini-3.8-flash': [{ in: 0.75, out: 3.75, free: true }, { from: '2027-01-01', in: 1.5, out: 7.5, free: true }],
  'gemini-3.6-flash': [{ in: 0.75, out: 3.75, free: true }, { from: '2027-01-01', in: 1.5, out: 7.5, free: true }],
  'gemini-3.1-pro-preview': [{ in: 2, out: 12 }],
  'gemini-3-flash-preview': [{ in: 0.5, out: 3, free: true }],
  // Gemini 3.8 TTS (checked 2026-12-30; audio output = 25 tokens/sec, free tier available)
  'gemini-3.8-flash-lite-tts': [
    { in: 0.5, out: 6, free: true },
    { from: '2027-01-01', in: 1, out: 12, free: true }
  ],
  'gemini-3.8-flash-tts': [
    { in: 0.5, out: 9, free: true },
    { from: '2027-01-01', in: 1, out: 18, free: true }
  ]
};

// Speech to text: US dollars per hour of audio. Groq: the speech-to-text page of its docs; OpenAI: "Whisper ...
// $0.006 / minute" on its pricing page. Both read on 2026-11-26. Groq bills at least 10 seconds per request.
// Gemini transcription is not priced: its audio input rate is not the text rate in the table above.
export const AUDIO_PRICES_PER_HOUR = {
  groq: { 'whisper-large-v3': 0.111, 'whisper-large-v3-turbo': 0.04 },
  openai: { 'whisper-1': 0.36 }
};
