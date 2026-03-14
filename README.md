# Windows Computer Agent

A basic Electron + TypeScript desktop app that lets OpenAI, Codex, Gemini, or a custom OpenAI-compatible provider run a Windows computer agent through local desktop-control tools.

- desktop screenshots
- mouse movement, clicks, drag, and scroll
- keyboard typing and shortcuts
- installed-app discovery and app launch
- selectable automation backends: PowerShell / Win32 or npm/bun packages
- optional hosted web search in OpenAI mode when the model is unsure about a UI flow
- Codex support using your local `~/.codex/auth.json` sign-in

## What it does

You give the app a task such as:

`Open Steam and launch Counter-Strike 2`

The app captures the current screen, sends that image plus the task to the selected provider, and then runs a tool loop where the model can:

1. inspect the latest screenshot
2. launch or discover apps
3. move the mouse and click through Windows UI
4. type text and use keyboard shortcuts
5. request a new screenshot to verify progress
6. use hosted web search in supported providers if the interface or app naming is unclear

## Stack

- Electron for the desktop shell and UI
- TypeScript across the main process, preload, and renderer
- OpenAI Responses API for OpenAI mode
- ChatGPT Codex Responses endpoint for Codex mode
- Gemini OpenAI-compatible Chat Completions API for Gemini mode
- OpenAI-compatible Chat Completions mode for providers like xAI/Grok or Groq
- Windows PowerShell + Win32 interop for screenshots, input simulation, and app launching
- Optional package-based automation using `robotjs`, `screenshot-desktop`, `get-installed-apps`, `get-windows`, and `open`

## Run it

If `npm` works normally on your machine:

```bash
npm install
npm start
```

If your global `npm` shim is broken, you can bypass it entirely with Node:

```bash
node scripts/build.mjs
node scripts/start.mjs
```

You can also set your provider keys in the environment instead of typing them into the UI:

```powershell
$env:OPENAI_API_KEY="your_openai_key_here"
$env:CODEX_ACCESS_TOKEN="your_codex_access_token_here"
$env:CODEX_ACCOUNT_ID="optional_chatgpt_account_id"
$env:GEMINI_API_KEY="your_gemini_api_key_here"
$env:OPENAI_COMPATIBLE_API_KEY="your_provider_key_here"
$env:OPENAI_COMPATIBLE_BASE_URL="https://api.x.ai/v1"
```

## Run TS backend with UI web app

The TypeScript backend in `src/main/web/server.ts` can run as a standalone local backend for the `src/ui` web app.

```bash
# Terminal 1: backend only (API + static UI serving from src/ui/apps/web/dist)
npm run backend:start

# Terminal 2: UI dev server with /api proxy to backend
npm run ui:web:dev
```

For a single command that builds the UI web bundle and starts the backend server:

```bash
npm run web
```

## Notes

- The agent controls your real mouse and keyboard.
- Coordinate actions are based on the latest screenshot image, so the model is instructed to refresh screenshots often.
- The provider selector supports `OpenAI`, `Codex (ChatGPT OAuth)`, `Gemini (OpenAI-compatible)`, and `OpenAI-compatible (Custom)`.
- Codex mode can auto-discover local auth from `%CODEX_HOME%\\auth.json` or `%USERPROFILE%\\.codex\\auth.json`.
- The automation selector lets you choose either the original `PowerShell / Win32` backend or an optional `npm/bun packages` backend.
- The control panel includes a `New Chat` button that clears the current transcript and screenshot state without changing your saved provider settings.
- The control panel also includes per-tool toggles so you can decide which agent tools are exposed to the model for a run.
- The custom OpenAI-compatible path adds a base URL field so you can target endpoints like xAI Grok at `https://api.x.ai/v1`.
- The default models are `gpt-5.4` for OpenAI, `gemini-2.5-flash` for Gemini, and `grok-4-1-fast-reasoning` for the custom compatible mode, but you can change the model in the UI.
- The default model for Codex is `gpt-5.3-codex`.
- `launch_app` is preferred over simulating the Start menu because it is more reliable on Windows.
- Gemini compatibility mode uses Chat Completions through Google's OpenAI-compatible endpoint, not the OpenAI Responses API.
- Hosted web search is currently only wired in OpenAI Responses mode. Codex and custom OpenAI-compatible providers fall back to screenshots and local tools.
- The timeline includes category filters so you can hide or isolate status, tools, API calls, model output, PowerShell, backend execution, screenshots, system messages, and final summaries.
- The current implementation is intentionally simple: one run at a time, one main window, and no persistence beyond local UI settings.

## Relevant references

- OpenAI Responses API: [platform.openai.com/docs/guides/responses](https://platform.openai.com/docs/guides/responses)
- OpenAI tool calling guide: [platform.openai.com/docs/guides/function-calling](https://platform.openai.com/docs/guides/function-calling)
- OpenAI web search guide: [platform.openai.com/docs/guides/tools-web-search](https://platform.openai.com/docs/guides/tools-web-search)
- Gemini OpenAI compatibility: [ai.google.dev/gemini-api/docs/openai](https://ai.google.dev/gemini-api/docs/openai)
- xAI API docs: [docs.x.ai](https://docs.x.ai)
- Electron: [electronjs.org](https://www.electronjs.org/)

## Possible upgrades

- add a provider-agnostic custom `web_search` function so Gemini mode can search too
- add a step-by-step approval mode for risky actions
- persist run transcripts and screenshots
- add window enumeration and focus switching
- swap the Windows automation backend for native GitHub libraries like RobotJS or `node-screenshots` if you want a pure Node backend instead of PowerShell
