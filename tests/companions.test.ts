// @vitest-environment node
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { parseResponseFile } from '../src/responses';

// Protocol-level tests: the Ollama companion runs as a real Node process, as a terminal would
// start it, against a mock Ollama server. No real Ollama model is involved. (MCP: tests/mcp.test.ts.)

const OLLAMA = resolve('companions/ollama/local-reader-ollama.mjs');
let dir = '';
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'lr-companions-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// A stand-in for Ollama on 127.0.0.1 that records requests.
function fakeOllama(handler: (path: string, body: any, res: import('node:http').ServerResponse) => void) {
  const requests: { path: string; body: any }[] = [];
  const server: Server = createServer((req, res) => {
    let data = '';
    req.on('data', c => { data += c; });
    req.on('end', () => { const body = data ? JSON.parse(data) : null; requests.push({ path: req.url!, body }); handler(req.url!, body, res); });
  });
  return new Promise<{ url: string; requests: typeof requests; close: () => void }>(done => server.listen(0, '127.0.0.1', () => {
    done({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, close: () => { server.closeAllConnections(); server.close(); } });
  }));
}
function run(args: string[]) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(done => {
    const p = spawn(process.execPath, [OLLAMA, ...args]);
    let stdout = '', stderr = '';
    p.stdout.on('data', c => { stdout += c; });
    p.stderr.on('data', c => { stderr += c; });
    p.on('exit', code => done({ code, stdout, stderr }));
  });
}
const context = `# Research context\n\n**Research objective:** Compare plans\n\n## Sources\n\n### [S1] Field guide\n\ntext\n\n## Source index\n\n- [S1] Field guide: <https://example.com/a>\n- [S2] Local report: local file “q3.pdf”\n`;

describe('Ollama companion', () => {
  it('lists models, sends the context with a fitting window and saves an importable answer', async () => {
    const ollama = await fakeOllama((path, _body, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(path === '/api/tags' ? { models: [{ name: 'llama3.2:latest' }] } : { message: { role: 'assistant', content: 'Plans differ [S1].' } }));
    });
    try {
      const list = await run(['--list-models', '--host', ollama.url]);
      expect(list).toMatchObject({ code: 0, stdout: 'llama3.2:latest\n' });
      const input = join(dir, 'context.md');
      writeFileSync(input, context);
      const ok = await run(['--model', 'llama3.2', '--input', input, '--host', ollama.url]);
      expect(ok.code).toBe(0);
      const chat = ollama.requests.find(r => r.path === '/api/chat')!.body;
      expect(chat).toMatchObject({ model: 'llama3.2', stream: false, messages: [{ role: 'user', content: context }], options: { num_ctx: 4096 } });
      const answer = readFileSync(join(dir, 'context-answer.md'), 'utf8');
      const parsed = parseResponseFile('context-answer.md', answer);
      expect(parsed).toMatchObject({ title: 'Compare plans', assistant: 'Ollama (llama3.2)', content: 'Plans differ [S1].' });
      expect(parsed.sources).toEqual([{ id: 'S1', title: 'Field guide', url: 'https://example.com/a' }]);
      // Never overwrites an existing answer without --force.
      const again = await run(['--model', 'llama3.2', '--input', input, '--host', ollama.url]);
      expect(again.code).toBe(1);
      expect(again.stderr).toMatch(/already exists/);
      // Large input: the window grows to fit, and is capped with a warning.
      const big = join(dir, 'big.json');
      writeFileSync(big, JSON.stringify({ objective: 'Big', sources: [{ id: 'S1', title: 'Huge', url: 'https://example.com/h', content: 'word '.repeat(150_000) }] }));
      const large = await run(['--model', 'm', '--input', big, '--output', join(dir, 'big-answer.md'), '--host', ollama.url]);
      expect(large.code).toBe(0);
      expect(ollama.requests.at(-1)!.body.options.num_ctx).toBe(131_072); // capped: about 187,500 tokens of input
      expect(large.stderr).toMatch(/Warning: the input is about \d+ tokens/);
      const small = await run(['--model', 'm', '--input', big, '--output', join(dir, 'big2.md'), '--context', '200000', '--host', ollama.url]);
      expect(ollama.requests.at(-1)!.body.options.num_ctx).toBe(200_000);
      expect(small.stderr).not.toMatch(/Warning/);
    } finally { ollama.close(); }
  });

  it('refuses non-local hosts and reports connection, HTTP, empty-answer and timeout failures', async () => {
    const input = join(dir, 'fail.md');
    writeFileSync(input, context);
    for (const host of ['http://example.com:11434', 'https://127.0.0.1:11434', 'http://192.168.1.5:11434', 'http://localhost.evil.test']) {
      const r = await run(['--model', 'm', '--input', input, '--host', host]);
      expect(r.code, host).toBe(1);
      expect(r.stderr).toMatch(/Only an Ollama server on this computer|Invalid host/);
    }
    const closed = await run(['--list-models', '--host', 'http://127.0.0.1:9']);
    expect(closed).toMatchObject({ code: 1 });
    expect(closed.stderr).toMatch(/not reachable/);
    const errors = await fakeOllama((path, body, res) => {
      if (body?.model === 'missing') { res.statusCode = 404; res.end(JSON.stringify({ error: 'model "missing" not found' })); return; }
      if (body?.model === 'empty') { res.end(JSON.stringify({ message: { content: '  ' } })); return; }
      // "slow" never answers.
    });
    try {
      const missing = await run(['--model', 'missing', '--input', input, '--output', join(dir, 'm.md'), '--host', errors.url]);
      expect(missing.stderr).toMatch(/HTTP 404: model "missing" not found/);
      const empty = await run(['--model', 'empty', '--input', input, '--output', join(dir, 'e.md'), '--host', errors.url]);
      expect(empty.stderr).toMatch(/empty answer/);
      const slow = await run(['--model', 'slow', '--input', input, '--output', join(dir, 's.md'), '--host', errors.url, '--timeout', '1']);
      expect(slow.code).toBe(1);
      expect(slow.stderr).toMatch(/did not answer within 1 seconds/);
      expect(existsSync(join(dir, 's.md'))).toBe(false);
    } finally { errors.close(); }
    expect((await run(['--model', 'm'])).stderr).toMatch(/Usage/);
    expect((await run(['--model', 'm', '--input', input, '--timeout', 'abc'])).stderr).toMatch(/--timeout must be/);
    expect((await run(['--bogus'])).stderr).toMatch(/Unknown option/);
    const blank = join(dir, 'blank.md');
    writeFileSync(blank, '  ');
    expect((await run(['--model', 'm', '--input', blank])).stderr).toMatch(/empty/);
  });
});
