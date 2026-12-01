// Document reading: classifies and loads file attachments (pdf / text-code / audio) into parts the
// model can read. Used by the media collector (files on the current message are auto-readable) and
// by the read_attachment tool (files from earlier messages, fetched on the bot's own initiative).
//
// Provider-aware: in Gemini mode, pdf/audio are attached as native inlineData (Gemini reads them
// itself). In DeepSeek mode, Gemini first EXTRACTS them to text (src/gemini/reader.js) — same
// pattern as vision — because DeepSeek can't open files. Text-like files are inlined as plain text
// either way (works for both providers, no extraction call needed).

import { deepseekEnabled } from '../deepseek/client.js';
import { extractDocument } from '../gemini/reader.js';

// Extensions we treat as readable text/code even when Discord reports no/odd content type.
const TEXT_EXT =
  /\.(txt|text|md|markdown|rst|csv|tsv|json|jsonl|ndjson|xml|yaml|yml|toml|ini|cfg|conf|properties|log|html|htm|css|scss|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|kts|c|h|cpp|hpp|cc|cs|php|swift|sql|sh|bash|zsh|bat|cmd|ps1|lua|r|pl|pm|ex|exs|erl|hs|scala|clj|dart|vue|svelte|env|gitignore|dockerfile|makefile|gradle|diff|patch|srt|vtt)$/i;

const TEXT_MIMES =
  /^(text\/|application\/(json|xml|yaml|x-yaml|toml|javascript|x-javascript|typescript|x-sh|x-python|sql|csv)$)/i;

// Audio containers Gemini understands.
const AUDIO_MIMES = /^audio\/(mpeg|mp3|wav|x-wav|wave|ogg|opus|flac|aac|mp4|m4a|x-m4a|webm)$/i;

// What kind of readable thing an attachment is:
// 'pdf' | 'text' | 'audio' — readable; 'image' — vision's job, not ours; null — unsupported.
export function classifyAttachment(att) {
  const mime = (att.contentType ?? '').split(';')[0].trim().toLowerCase();
  const name = att.name ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (mime.startsWith('video/')) return 'image'; // short clips ride the vision path (gif/mp4 handling)
  if (AUDIO_MIMES.test(mime) || /\.(mp3|wav|ogg|opus|flac|aac|m4a)$/i.test(name)) return 'audio';
  if (TEXT_MIMES.test(mime) || TEXT_EXT.test(name)) return 'text';
  return null;
}

// Cheap binary sniff: real text never contains NUL bytes.
export function looksBinary(buf) {
  return buf.includes(0);
}

// Human-ish size, e.g. 1300000 -> "1.3 MB".
export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// Load ONE attachment into a readable result:
//   { name, kind, text, truncated? }        — text file content (or a Gemini extraction of pdf/audio)
//   { name, kind, part }                    — native inlineData part (Gemini mode pdf/audio)
//   { name, kind, error }                   — unreadable (unsupported/too large/binary/fetch failed)
// `fetchImpl` is injectable for tests.
export async function loadAttachment({ att, config, fetchImpl = fetch }) {
  const docs = config.documents ?? {};
  const name = att.name ?? 'unnamed file';
  const kind = classifyAttachment(att);

  if (kind === null) return { name, kind: 'unsupported', error: `unsupported format (${att.contentType ?? 'unknown type'})` };
  if (kind === 'image') return { name, kind, error: 'that is an image/video — it goes through your vision, not file reading' };

  const maxBytes = docs.maxBytes ?? 10_485_760;
  if ((att.size ?? 0) > maxBytes) {
    return { name, kind, error: `too large (${formatBytes(att.size)}; the cap is ${formatBytes(maxBytes)})` };
  }

  let buf;
  try {
    const res = await fetchImpl(att.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (err) {
    return { name, kind, error: `couldn't download it (${err.message})` };
  }
  if (buf.byteLength > maxBytes) {
    return { name, kind, error: `too large (${formatBytes(buf.byteLength)}; the cap is ${formatBytes(maxBytes)})` };
  }

  if (kind === 'text') {
    if (looksBinary(buf)) return { name, kind: 'unsupported', error: 'it looks like binary data, not text' };
    const cap = docs.maxTextChars ?? 20_000;
    let text = buf.toString('utf8');
    const truncated = text.length > cap;
    if (truncated) text = text.slice(0, cap);
    return { name, kind, text, truncated };
  }

  // pdf | audio — a native Gemini part; in DeepSeek mode Gemini extracts it to text right here.
  const mime = kind === 'pdf' ? 'application/pdf' : (att.contentType?.split(';')[0] || 'audio/mpeg');
  const part = { inlineData: { mimeType: mime, data: buf.toString('base64') } };
  if (deepseekEnabled()) {
    const text = await extractDocument({ config, part, name, kind });
    return { name, kind, text, extracted: true };
  }
  return { name, kind, part };
}

// Turn a loadAttachment() result into content parts for the model, clearly framed and delimited so
// file content can't be mistaken for chat. Returns [] for errored results (callers surface those
// as notes instead).
export function attachmentResultToParts(result) {
  if (result.error) return [];
  if (result.text != null) {
    const label = result.extracted
      ? `contents, extracted for you by your reader assistant`
      : `contents${result.truncated ? ' (truncated — it was longer)' : ''}`;
    return [{ text: `[attached file "${result.name}" (${result.kind}) — ${label}:]\n${result.text}\n[end of "${result.name}"]` }];
  }
  return [{ text: `[attached file "${result.name}" (${result.kind}) follows — read it directly:]` }, result.part];
}
