#!/usr/bin/env node
// Local Reader Ollama companion: sends a context file you exported from the Context
// Builder to an Ollama model running on this computer, and saves the answer as a Markdown
// file you can import into Local Reader's AI response library. It only talks to Ollama on
// this machine (localhost), runs once and exits. No dependencies, no background service.
//
//   node local-reader-ollama.mjs --model llama3.2 --input context.md [--output answer.md]
//   node local-reader-ollama.mjs --list-models

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';

const HELP = `Usage:
  node local-reader-ollama.mjs --model <name> --input <context file> [--output <answer.md>] [--host http://127.0.0.1:11434]
                                [--context <tokens>] [--timeout <seconds>] [--force]
  node local-reader-ollama.mjs --list-models [--host …]

The input is a Markdown, JSON or XML file downloaded from Local Reader's Context Builder.
The answer is written as Markdown with front matter, ready for Library → AI responses → Import files.
Only an Ollama server on this computer (localhost, 127.0.0.1 or ::1) is accepted.
--context sets the model's context window (Ollama's num_ctx). By default it is sized to fit
the input (4,096 to 131,072 tokens), because Ollama otherwise cuts long input without warning.
--timeout defaults to 1800 seconds.`;

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === '--list-models' || key === '--help' || key === '--force') out[key.slice(2)] = true;
    else if (['--model', '--input', '--output', '--host', '--context', '--timeout'].includes(key)) {
      if (argv[i + 1] === undefined) throw new Error(`${key} needs a value.`);
      out[key.slice(2)] = argv[++i];
    }
    else throw new Error(`Unknown option: ${key}\n\n${HELP}`);
  }
  return out;
}

// The companion must never send research to another machine.
function localHost(value = 'http://127.0.0.1:11434') {
  let url;
  try { url = new URL(value); } catch { throw new Error(`Invalid host address: ${value}`); }
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Only an Ollama server on this computer is allowed (http://localhost, 127.0.0.1 or [::1]).');
  return url.origin;
}

const positive = (value, name, max) => {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} must be a whole number from 1 to ${max}.`);
  return n;
};

async function call(host, path, body, timeoutMs = 10_000) {
  let response;
  try {
    response = await fetch(`${host}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) } : { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new Error(`Ollama did not answer within ${Math.round(timeoutMs / 1000)} seconds. Try a smaller context, a smaller model or a longer --timeout.`);
    throw new Error(`Ollama is not reachable at ${host}. Start Ollama and try again.`);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}${data.error ? `: ${data.error}` : ''}.`);
  return data;
}

// The source list of the exported context, so citations such as [S1] keep their meaning
// after import (Markdown source index, JSON sources or XML documents).
function sourcesOf(text) {
  const found = [];
  try {
    const data = JSON.parse(text);
    if (Array.isArray(data?.sources)) for (const s of data.sources) found.push([s.id, s.title, s.url ?? (s.file ? `file:///${encodeURIComponent(s.file)}` : '')]);
  } catch {
    for (const m of text.matchAll(/^- \[(S\d{1,3})\] (.*?): <([^>]+)>\s*$/gm)) found.push([m[1], m[2], m[3]]);
    for (const m of text.matchAll(/<document index="\d+" id="(S\d{1,3})">\s*<title>([^<]*)<\/title>\s*<source>([^<]*)<\/source>/g)) found.push([m[1], m[2], /^https?:/.test(m[3]) ? m[3] : '']);
  }
  const unescape = v => String(v ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return found.filter(([id]) => /^S\d{1,3}$/.test(id)).slice(0, 200).map(([id, title, url]) => `${id}: ${JSON.stringify(url ? `${unescape(title)} | ${unescape(url)}` : unescape(title))}`);
}

const titleOf = (text, file) => (text.match(/\*\*Research objective:\*\*\s*(.+)/)?.[1] || text.match(/"objective":\s*"([^"]+)"/)?.[1] || text.match(/<objective>([^<]+)<\/objective>/)?.[1] || `Answer to ${basename(file)}`).trim().slice(0, 200);

async function main() {
  const opts = args(process.argv.slice(2));
  if (opts.help) { console.log(HELP); return; }
  const host = localHost(opts.host);
  const timeout = (positive(opts.timeout, 'timeout', 86_400) ?? 1800) * 1000;
  const context = positive(opts.context, 'context', 1_048_576);
  if (opts['list-models']) {
    const { models = [] } = await call(host, '/api/tags', undefined, Math.min(timeout, 30_000));
    console.log(models.length ? models.map(m => m.name).join('\n') : 'No models installed. Run: ollama pull llama3.2');
    return;
  }
  if (!opts.model || !opts.input) throw new Error(HELP);
  const text = readFileSync(opts.input, 'utf8');
  if (!text.trim()) throw new Error('The input file is empty.');
  const output = opts.output || opts.input.replace(/(\.(md|json|xml|txt))?$/i, '-answer.md');
  if (existsSync(output) && !opts.force) throw new Error(`${output} already exists. Choose another --output or add --force.`);
  // About four characters per token; the window is sized to the input plus room for the answer.
  const estimate = Math.ceil(text.length / 4);
  const numCtx = context ?? Math.min(131_072, Math.max(4096, Math.ceil((estimate + 2048) / 1024) * 1024));
  if (estimate > numCtx) process.stderr.write(`Warning: the input is about ${estimate} tokens but the context window is ${numCtx}. Ollama will cut the beginning of the input. Reduce the export with the Context Builder's token budget or raise --context.\n`);
  process.stderr.write(`Asking ${opts.model} on ${host} (context window ${numCtx} tokens). This runs on your computer and can take a while…\n`);
  const started = Date.now();
  const data = await call(host, '/api/chat', { model: opts.model, stream: false, messages: [{ role: 'user', content: text }], options: { num_ctx: numCtx } }, timeout);
  const answer = data?.message?.content;
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('Ollama returned an empty answer.');
  const front = ['---', `title: ${JSON.stringify(titleOf(text, opts.input))}`, `assistant: ${JSON.stringify(`Ollama (${opts.model})`)}`, `date: ${new Date().toISOString()}`, `source_file: ${JSON.stringify(basename(opts.input))}`, ...sourcesOf(text), '---'].join('\n');
  writeFileSync(output, `${front}\n\n${answer.trim()}\n`, { encoding: 'utf8', flag: opts.force ? 'w' : 'wx' });
  process.stderr.write(`Saved the answer to ${output} (${Math.round((Date.now() - started) / 1000)} s). Import it in Local Reader: Library → AI responses → Import files.\n`);
}

main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`); process.exitCode = 1; });
