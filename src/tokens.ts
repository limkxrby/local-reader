// Local, model-agnostic size estimates. Real tokenizers differ by model, so every
// value from this module must be presented to users as an estimate.

const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/gu;
const WORD = /[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu;

function cjkCount(text: string): number {
  return text.match(CJK)?.length ?? 0;
}

export function countWords(text: string): number {
  if (!text) return 0;
  const cjk = cjkCount(text);
  const latin = text.replace(CJK, ' ').match(WORD)?.length ?? 0;
  return latin + cjk;
}

// Roughly four characters per token for Latin-script prose and code, with a floor
// of 1.3 tokens per word for short-word text; CJK characters count about one each.
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = cjkCount(text);
  const rest = text.length - cjk;
  const words = (text.replace(CJK, ' ').match(WORD)?.length ?? 0);
  return Math.ceil(Math.max(rest / 4, words * 1.3) + cjk);
}

export function readingMinutes(words: number): number {
  return words ? Math.max(1, Math.round(words / 230)) : 0;
}

const number = new Intl.NumberFormat('en');
export const formatNumber = (value: number) => number.format(value);
export const formatTokens = (value: number) => `≈${number.format(value)} tokens`;

export interface TextStats { words: number; tokens: number; minutes: number }
export function textStats(text: string): TextStats {
  const words = countWords(text);
  return { words, tokens: estimateTokens(text), minutes: readingMinutes(words) };
}

export const TOKEN_ESTIMATE_NOTE = 'Token counts are local estimates. Each AI model uses its own tokenizer, so actual counts vary.';
