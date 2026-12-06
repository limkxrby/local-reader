# Local Reader companions (optional)

These two small Node.js scripts are **not part of the Chrome extension**. They are not
included in the extension package, need no account or API key, and nothing in Local
Reader depends on them. Each one runs only when you start it, on your own computer, and
exits when it is done. Both need Node.js 20 or later and have no dependencies.

| Companion | What it does | Network |
| --- | --- | --- |
| `mcp/local-reader-mcp.mjs` | Lets an MCP client (for example Claude Desktop) search and read your saved articles, highlights, notes, collections and AI responses from a backup file you exported. Read-only. | None. It talks to the MCP client over stdin/stdout and opens no port. |
| `ollama/local-reader-ollama.mjs` | Sends a context file you downloaded from the Context Builder to an Ollama model on this computer and saves the answer as Markdown, ready to import into the AI response library. | Only `http://localhost` / `127.0.0.1` / `[::1]` (your local Ollama). Other hosts are refused. |

## MCP companion

1. In Local Reader, open the Library and choose **Export backup**. Save the file somewhere
   permanent, for example `Documents/local-reader-backup.json`.
2. Add the server to your MCP client. For Claude Desktop, edit `claude_desktop_config.json`:

   ```json
   {
     "mcpServers": {
       "local-reader": {
         "command": "node",
         "args": ["C:/path/to/local-reader/companions/mcp/local-reader-mcp.mjs", "C:/Users/you/Documents/local-reader-backup.json"]
       }
     }
   }
   ```

3. Restart the client. Tools: `search_articles`, `get_article`, `list_collections`,
   `get_collection`, `search_ai_responses`.

The server reads the backup file again when it changes, so exporting a new backup over the
old file updates what the client sees. It never writes to the file, opens no other file,
runs no commands and opens no network port. Files over 200 MB, or files that are not a
Local Reader backup, are refused.

What a connected client can read: every article in the backup that is not in Trash (text,
notes, highlights, tags), collection names and descriptions, and AI responses. Prompts,
AI settings and context packages are not offered. To limit what a client can see, export a
backup from a separate browser profile that holds only that research, or remove articles
before exporting; the companion cannot restrict access within one backup file.

It speaks MCP over stdio (JSON-RPC 2.0), protocol versions 2025-06-18, 2025-03-26 and
2024-11-05. The automated tests (`tests/companions.test.ts`) drive the protocol directly:
initialise, list tools, call each tool, error handling and file reloading. They are not a
test with a real MCP client; check it with your client before relying on it.

**Privacy:** whatever the tools return is passed by your MCP client to its AI model. If that
model runs in the cloud (as Claude Desktop's does), the articles you ask about leave your
computer through that client, under that service's terms. The companion itself sends
nothing anywhere. Saved web pages can contain text written to manipulate AI models; the
server marks article text as untrusted data, but treat answers with care.

## Ollama companion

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
