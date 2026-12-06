# Local Reader companions (optional, experimental)

These two small Node.js scripts are **not part of the Chrome extension** and are
**experimental**: neither has been tested with a real MCP client application or a real Ollama
model yet (see "What has been tested" below). They are not included in the extension package,
need no account or API key, and nothing in Local Reader depends on them. Each one runs only
when you start it, on your own computer. Both need Node.js 20 or later and have no dependencies.

| Companion | What it does | Network |
| --- | --- | --- |
| `mcp/local-reader-mcp.mjs` | Lets an MCP client (for example Claude Desktop) read the research you exported for it: JSON context files from the Context Builder. Read-only. Never your whole library. | None. It talks to the MCP client over stdin/stdout and opens no port. |
| `ollama/local-reader-ollama.mjs` | Sends a context file you downloaded from the Context Builder to an Ollama model on this computer and saves the answer as Markdown, ready to import into the AI response library. | Only `http://localhost` / `127.0.0.1` / `[::1]` (your local Ollama). Other hosts are refused. |

## MCP companion (experimental)

The companion shares **only what you deliberately export for it**:

1. In the Context Builder, include just the sources you want the AI client to see (and turn
   on Redaction if you want). Set **Export format** to **JSON** and choose **Download JSON**.
   Save the file somewhere permanent, for example `Documents/ai-share/pricing-research.json`.
2. Add the server to your MCP client with that file. For Claude Desktop, edit
   `claude_desktop_config.json`:

   ```json
   {
     "mcpServers": {
       "local-reader": {
         "command": "node",
         "args": ["C:/path/to/local-reader/companions/mcp/local-reader-mcp.mjs", "C:/Users/you/Documents/ai-share/pricing-research.json"]
       }
     }
   }
   ```

   You can list up to 20 context files. Each becomes C1, C2, … and its sources C1-S1, C1-S2, …
3. Restart the client. Tools: `list_context` (objective, instructions and source list),
   `search_sources` and `get_source`.

What a connected client can read: the sources included in the context files you listed, with
the notes, highlights, objective and instructions in them, after any redaction you chose. It
cannot read sources you excluded, other files, your library, collections, AI responses or
backups. **A full Local Reader backup is refused**, even if you pass one. Paths come only from
the command line, never from the AI client. The server never writes to any file, runs no
commands and opens no network port. To share something different, export a new context file
(overwriting the old one updates what the client sees) or change the configuration.

It speaks MCP over stdio (JSON-RPC 2.0), protocol versions 2025-06-18, 2025-03-26 and 2024-11-05.

**Privacy:** whatever the tools return is passed by your MCP client to its AI model. If that
model runs in the cloud (as Claude Desktop's does), the sources you shared leave your computer
through that client, under that service's terms. The companion itself sends nothing anywhere.
Saved web pages can contain text written to manipulate AI models; the server marks source text
as untrusted data, but treat answers with care.

## Ollama companion (experimental)

1. Install [Ollama](https://ollama.com) and pull a model, for example `ollama pull llama3.2`.
2. In the Context Builder, choose **Download** (Markdown, JSON or XML).
3. Run:

   ```sh
   node companions/ollama/local-reader-ollama.mjs --model llama3.2 --input research-context-2026-12-05.md
   ```

   The answer is saved next to the input as `…-answer.md` (use `--output` to choose a name;
   an existing file is never overwritten unless you add `--force`).
4. In the Library, open **AI responses → Import files** and choose the answer file.

`--list-models` shows the models installed in Ollama. Everything stays on this computer.

Options:

- `--host` must be `http://localhost`, `http://127.0.0.1` or `http://[::1]` (any port;
  default `http://127.0.0.1:11434`). Any other host is refused before a connection is made.
- `--context <tokens>` sets Ollama's context window (`num_ctx`). By default it is sized to the
  input, between 4,096 and 131,072 tokens, because Ollama otherwise silently cuts long input
  to its default window. A warning is printed when the input is larger than the window. Larger windows
  need more memory; the model's own maximum still applies.
- `--timeout <seconds>` (default 1800) stops waiting for a slow model.

The answer file has front matter with the title, assistant (`Ollama (model)`), date, input
file name and the input's source list (`S1: "Title | address"`), so the AI response
library shows which source each `[S1]` citation refers to.

The companion does not install Ollama or download models. Ollama itself listens on
127.0.0.1 by default; do not change its `OLLAMA_HOST` to a public address, because Ollama's
API has no authentication. The automated tests use a mock Ollama server on 127.0.0.1; no
real model has been run as part of this project's tests.

## What has been tested

- MCP: `tests/mcp.test.ts` starts the server as a real process and drives the protocol
  directly (initialise, list tools, call each tool, errors), using a context file produced by
  the extension's own JSON exporter. It checks that excluded sources, other files, other ids and
  full backups cannot be read. It is **not** a test with an MCP client application; until it has
  been checked with one (for example Claude Desktop), treat the companion as experimental.
- Ollama: `tests/companions.test.ts` runs the command against a mock Ollama server on
  127.0.0.1. No real model has been run; Ollama was not installed on the test machine.
