import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The documentation collector asks Chrome for access to one website and removes the access it
// added when the panel closes. Chrome's prompt cannot be accepted in an automated browser, so this
// test runs the real component with a stubbed chrome.permissions and a stubbed page fetch.
vi.mock('../src/download', async original => ({
  ...(await original<typeof import('../src/download')>()),
  fetchPage: vi.fn(async (url: string) => ({ url, page: new DOMParser().parseFromString('<title>Start</title><main><a href="install">Install</a></main>', 'text/html') })),
}));
const { CollectDocs } = await import('../src/Collect');
const { fetchPage } = await import('../src/download');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };

let root: Root;
let host: HTMLElement;
const permissions = { contains: vi.fn(), request: vi.fn(), remove: vi.fn(async () => true) };

beforeEach(() => {
  vi.mocked(fetchPage).mockClear();
  for (const f of Object.values(permissions)) f.mockClear();
  (globalThis as { chrome?: unknown }).chrome = { permissions };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { host.remove(); });

async function open() {
  await act(async () => root.render(createElement(CollectDocs, { existing: new Set<string>(), onAdd: () => 0, onClose: () => undefined })));
}
async function findPages(address: string) {
  const input = host.querySelector<HTMLInputElement>('input[type=url]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, address);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { host.querySelector('form')!.requestSubmit(); });
}

describe('documentation collector site access', () => {
  it('asks only for the one website, and removes the access it added when closed', async () => {
    permissions.contains.mockResolvedValue(false);
    permissions.request.mockResolvedValue(true);
    await open();
    await findPages('https://docs.example.com/guide/start');
    expect(permissions.request).toHaveBeenCalledTimes(1);
    expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://docs.example.com/*'] });
    expect(fetchPage).toHaveBeenCalledWith('https://docs.example.com/guide/start', expect.any(AbortSignal), { explainRedirects: true });
    expect(host.textContent).toContain('Install');
    expect(permissions.remove).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    expect(permissions.remove).toHaveBeenCalledWith({ origins: ['https://docs.example.com/*'] });
  });

  it('keeps access the user had already granted', async () => {
    permissions.contains.mockResolvedValue(true);
    await open();
    await findPages('https://docs.example.com/guide/start');
    expect(permissions.request).not.toHaveBeenCalled();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    expect(permissions.remove).not.toHaveBeenCalled();
  });

  it('reads nothing when access is refused or the address is not a website', async () => {
    permissions.contains.mockResolvedValue(false);
    permissions.request.mockResolvedValue(false);
    await open();
    await findPages('https://docs.example.com/guide/start');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Site access was not granted, so nothing was read.');
    await findPages('file:///C:/secret/notes.html');
    expect(host.querySelector('[role=alert]')!.textContent).toContain('starting with https://');
    expect(permissions.request).toHaveBeenCalledTimes(1);
    expect(fetchPage).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    expect(permissions.remove).not.toHaveBeenCalled();
  });
});
