# Windows Computer Agent

A basic Electron + TypeScript desktop app that lets an OpenAI model control a real Windows machine through local tools:

- desktop screenshots
- mouse movement, clicks, drag, and scroll
- keyboard typing and shortcuts
- installed-app discovery and app launch
- optional web search when the model is unsure about a UI flow

## What it does

You give the app a task such as:

`Open Steam and launch Counter-Strike 2`

The app captures the current screen, sends that image plus the task to OpenAI, and then runs a tool loop where the model can:

1. inspect the latest screenshot
2. launch or discover apps
3. move the mouse and click through Windows UI
4. type text and use keyboard shortcuts
5. request a new screenshot to verify progress
6. use OpenAI web search if the interface or app naming is unclear

## Stack

- Electron for the desktop shell and UI
- TypeScript across the main process, preload, and renderer
- OpenAI Responses API for reasoning, tool calling, and optional web search
- Windows PowerShell + Win32 interop for screenshots, input simulation, and app launching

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

You can also set your API key in the environment instead of typing it into the UI:

```powershell
$env:OPENAI_API_KEY="your_api_key_here"
```

## Notes

- The agent controls your real mouse and keyboard.
- Coordinate actions are based on the latest screenshot image, so the model is instructed to refresh screenshots often.
- The app defaults to `gpt-5.4`, but you can change the model in the UI.
- `launch_app` is preferred over simulating the Start menu because it is more reliable on Windows.
- The current implementation is intentionally simple: one run at a time, one main window, and no persistence beyond local UI settings.

## Relevant references

- OpenAI Responses API: [platform.openai.com/docs/guides/responses](https://platform.openai.com/docs/guides/responses)
- OpenAI tool calling guide: [platform.openai.com/docs/guides/function-calling](https://platform.openai.com/docs/guides/function-calling)
- OpenAI web search guide: [platform.openai.com/docs/guides/tools-web-search](https://platform.openai.com/docs/guides/tools-web-search)
- Electron: [electronjs.org](https://www.electronjs.org/)

## Possible upgrades

- add a step-by-step approval mode for risky actions
- persist run transcripts and screenshots
- add window enumeration and focus switching
- swap the Windows automation backend for native GitHub libraries like RobotJS or `node-screenshots` if you want a pure Node backend instead of PowerShell
