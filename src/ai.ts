import { buildContext, sourceFromArticle } from './context';
import type { Article } from './model';
import { findPrompt } from './prompts';
import { getSettings, listPrompts } from './storage';
import { estimateTokens } from './tokens';

// One-click context for a single article, using the user's default template and
// inclusion preferences. Used by the popup and the reader.
export async function quickContext(article: Article): Promise<{ text: string; tokens: number }> {
  const [settings, custom] = await Promise.all([getSettings(), listPrompts()]);
  const text = buildContext({
    objective: '', customInstructions: '', template: findPrompt(settings.defaultPromptId, custom),
    includeHighlights: settings.includeHighlights, includeNotes: settings.includeNotes,
    sources: [sourceFromArticle(article)],
  });
  return { text, tokens: estimateTokens(text) };
}

export async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); }
  catch { throw new Error('The clipboard is unavailable. Use Preview & edit to download Markdown instead.'); }
}
