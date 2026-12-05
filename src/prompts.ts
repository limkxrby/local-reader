import { PLATFORM_IDS, type PlatformId } from './platforms';

export interface PromptTemplate {
  id: string;
  name: string;
  body: string;
  builtIn?: boolean;
  createdAt: number;
  updatedAt: number;
}

export const NO_TEMPLATE = 'none';

const builtIn = (id: string, name: string, body: string): PromptTemplate => ({ id: `builtin:${id}`, name, body, builtIn: true, createdAt: 0, updatedAt: 0 });

// Templates are plain text. They work with any assistant and need no AI API.
export const BUILT_IN_PROMPTS: PromptTemplate[] = [
  builtIn('summarize', 'Summarize', 'Summarize the sources. Start with a short overview, then list the key points, then note open questions or gaps in the evidence.'),
  builtIn('explain', 'Explain and teach', 'Explain the main ideas in the sources as a patient teacher would. Define key terms, give a simple example, and build from the basics to the more advanced points.'),
  builtIn('compare', 'Compare sources', 'Compare the sources. Identify where they agree, where they disagree and what each one adds. Assess the strength of the evidence behind each position.'),
  builtIn('fact-check', 'Fact-check', 'Fact-check the main claims in the sources. For each claim, say whether the supplied sources support it, contradict it or leave it unverified. Flag claims that need checking against outside evidence. Do not invent evidence.'),
  builtIn('technical-docs', 'Technical documentation analysis', 'Analyse this technical documentation. Summarize its purpose, key concepts, setup steps, APIs or configuration options, limitations and common pitfalls. Quote exact names, commands and values from the sources.'),
  builtIn('market', 'Market research', 'Analyse the sources for market research. Identify indicators of market size, customer segments, needs and pain points, trends and signals of demand. Keep evidence separate from inference.'),
  builtIn('competitors', 'Competitor analysis', 'Analyse the competitors described in the sources. For each, summarize positioning, offering, pricing where stated, strengths and weaknesses. Finish with gaps and opportunities.'),
  builtIn('action-plan', 'Action plan', 'Turn the sources into a practical action plan. List concrete steps in order, with prerequisites where relevant, and name the source behind each recommendation.'),
  builtIn('opposing', 'Explore opposing arguments', 'Identify the main arguments in the sources, then present the strongest opposing arguments. Note what evidence would change each conclusion.'),
  builtIn('study-guide', 'Study guide', 'Create a study guide from the sources: learning objectives, key concepts with short explanations, important facts and a short self-check section.'),
  builtIn('flashcards', 'Flashcards', 'Create flashcards from the sources as Question / Answer pairs. Keep each card to one fact or concept and add the source identifier to each card.'),
  builtIn('practice', 'Practice questions', 'Write practice questions based on the sources: multiple choice, short answer and one open-ended question, followed by an answer key that cites the sources.'),
  builtIn('extract', 'Extract key information', 'Extract the key information from the sources as a structured list: people, organisations, dates, figures, definitions and claims. Cite the source of each item.'),
  builtIn('custom', 'Custom instructions', 'Follow the custom instructions provided below.'),
];

export function validatePrompt(value: unknown): PromptTemplate {
  if (!value || typeof value !== 'object') throw new Error('Invalid prompt.');
  const p = value as Record<string, unknown>;
  if (typeof p.id !== 'string' || !p.id || p.id.length > 100 || p.id.startsWith('builtin:')) throw new Error('Invalid prompt id.');
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 200) throw new Error('Give the prompt a name (up to 200 characters).');
  if (typeof p.body !== 'string' || !p.body.trim() || p.body.length > 20_000) throw new Error('Prompt instructions are required (up to 20,000 characters).');
  for (const key of ['createdAt', 'updatedAt']) if (typeof p[key] !== 'number' || !Number.isFinite(p[key]) || (p[key] as number) < 0) throw new Error('Invalid prompt date.');
  return { id: p.id, name: p.name.trim(), body: p.body, createdAt: p.createdAt as number, updatedAt: p.updatedAt as number };
}

export function allPrompts(custom: PromptTemplate[], favorites: string[]): PromptTemplate[] {
  const all = [...BUILT_IN_PROMPTS, ...[...custom].sort((a, b) => a.name.localeCompare(b.name))];
  return [...all.filter(p => favorites.includes(p.id)), ...all.filter(p => !favorites.includes(p.id))];
}

export function findPrompt(id: string, custom: PromptTemplate[]): PromptTemplate | undefined {
  return [...BUILT_IN_PROMPTS, ...custom].find(p => p.id === id);
}

export interface AiSettings {
  preferredPlatform: PlatformId;
  customPlatformName: string;
  customPlatformUrl: string;
  defaultPromptId: string;
  favoritePromptIds: string[];
  includeHighlights: boolean;
  includeNotes: boolean;
}

export const DEFAULT_SETTINGS: AiSettings = {
  preferredPlatform: 'chatgpt', customPlatformName: '', customPlatformUrl: '',
  defaultPromptId: NO_TEMPLATE, favoritePromptIds: [], includeHighlights: true, includeNotes: true,
};

// Unknown or malformed fields fall back to defaults so a damaged record never blocks the UI.
export function validateSettings(value: unknown): AiSettings {
  const s = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = (v: unknown, max: number, fallback: string) => typeof v === 'string' && v.length <= max ? v : fallback;
  return {
    preferredPlatform: PLATFORM_IDS.includes(s.preferredPlatform as PlatformId) ? s.preferredPlatform as PlatformId : DEFAULT_SETTINGS.preferredPlatform,
    customPlatformName: text(s.customPlatformName, 100, ''),
    customPlatformUrl: text(s.customPlatformUrl, 2000, ''),
    defaultPromptId: text(s.defaultPromptId, 100, NO_TEMPLATE) || NO_TEMPLATE,
    favoritePromptIds: Array.isArray(s.favoritePromptIds) ? [...new Set(s.favoritePromptIds.filter((id): id is string => typeof id === 'string' && id.length <= 100))].slice(0, 500) : [],
    includeHighlights: typeof s.includeHighlights === 'boolean' ? s.includeHighlights : true,
    includeNotes: typeof s.includeNotes === 'boolean' ? s.includeNotes : true,
  };
}
