[English](README.md) · [Português (Brasil)](README.pt-BR.md)

<p align="center">
  <img src="docs/screenshots/image_6ba72ad9.jpg" alt="BionicLLM Studio banner" width="100%">
</p>

# BionicLLM Studio

**Local-first AI desktop studio and agent harness built with Tauri 2, Rust, and Node.js.** Chat with local LLMs (Ollama, llama.cpp, LM Studio, GGUF) or cloud APIs, run agents with MCP tools, write code with a human-in-the-loop review flow, and generate images, video and music — all on your own machine.

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/ronnepereira/BionicLLM-Studio)](https://github.com/ronnepereira/BionicLLM-Studio/releases/latest)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-edition_2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Platform: Windows](https://img.shields.io/badge/Windows-x64%20MSI-0078D6?logo=windows&logoColor=white)](https://github.com/ronnepereira/BionicLLM-Studio/releases/latest)

**Keywords:** local AI, private LLM, AI desktop app, agent harness, MCP tools, Ollama, llama.cpp, GGUF, uncensored models, computer use, AI agents, Windows AI studio.

[Download the Windows x64 installer](https://github.com/ronnepereira/BionicLLM-Studio/releases/latest) · [Website](https://ronnepereira.github.io/BionicLLM-Studio/). The app checks GitHub for new versions and asks for confirmation before installing.

The repository also includes source code for Linux and macOS. Both platforms are experimental in this distribution.

## Why local-first?

Most LLM clients only stream chat text. BionicLLM Studio separates the **desktop studio** (profiles, model management, UI) from the **agent harness** (tool interception, context hygiene, retries, fallbacks, and human-in-the-loop approvals):

- **Desktop AI workspace** — switch local and cloud models, tune reasoning effort, inspect logs, keep workspaces organized.
- **Deterministic agent harness** — intercepts tool calls, enforces permission policies, prunes or compacts heavy context, retries and falls back between providers automatically.
- **Human-in-the-loop review** — preview diffs, stage edits, approve sensitive filesystem, shell or MCP actions before they execute.
- **Computer use and vision loops** — screen perception and action execution with context-window protection.
- **Universal provider routing** — works with local OpenAI-compatible servers (`http://localhost:11434/v1`, `http://localhost:1234/v1`) and remote providers.

Your chats, files and models stay on your machine. Nothing is sent to a third party unless you configure a cloud provider.

## Getting started with models

A model is the AI that answers your messages or generates content. Choose how you want to run it.

- **On your computer.** Open **Models → Get new** to download a model, or open an existing **GGUF** file from **Models → GGUF file**. The app can also connect to Ollama or LM Studio. After downloading a local model, you can chat offline. Performance depends on your hardware.
- **Online.** Open **Settings → Providers** to connect an AI service. Some services require an access key or charge for usage.

BionicLLM Studio also supports **uncensored models**. Content filtering depends on the model and, when you use a cloud service, the service's own rules.

In **Chat**, click the model selector next to the message box. You can switch models whenever you need to.

| Area | What you can do |
| --- | --- |
| **Chat** | Ask questions, write text, or share images with models that support vision. |
| **Code and Agents** | Get help writing and reviewing code, or run tasks with the tools you authorize. |
| **Voice** | Speak through your microphone and listen to responses from the model selected in Chat. |
| **Compare** | Ask different models the same question and view their answers side by side. |
| **Benchmark** | Measure how fast local models run on your computer. |
| **Create** | Generate or edit images, create videos, and generate music. Options depend on the models and services you configure. |

## Tools and features

### Appearance and personalization

- **Light and dark themes.** Switch themes from the top bar or in **Settings → Appearance**.
- **Image or video chat backgrounds.** Choose a local file or direct link. Adjust the dimming to keep text readable.
- **Interface controls.** Change the language, interface size, button colors, and profile picture. Open or collapse the sidebars and resize the right panel.

### Chat, files, and voice

- **Conversation history.** Search, rename, or duplicate chats. Edit a message, regenerate a reply, or branch into a new conversation.
- **Message queue.** Send another request while the AI is responding. Queued messages go out automatically in order in Chat and Code.
- **Questions with options.** When the model needs clarification in Chat or Code, pick an option or type your own answer. The message queue waits for your reply.
- **In-app help.** Ask the model where to find an option. For example, font size is in **Settings → General → Appearance → Chat font size**.
- **Audio transcription.** In Chat or Code, open **Transcribe audio** next to the microphone. Record, select an audio or video file, or paste a public HTTPS link that points directly to the media. Review the transcript, add it to your message, or save it as a TXT file. Files and links use local faster-whisper, available in **Settings → Voice and Remote Access**. For YouTube or Vimeo, use a file you have permission to download or a direct link to the media.
- **Formatted replies.** Read lists, tables, code blocks, LaTeX formulas, and color swatches next to color codes. Chat also includes an emoji picker.
- **Images and documents.** Attach images for vision models. Add documents as references and ask questions about their contents.
- **Memory and personas.** Choose how the assistant speaks and what it can remember across conversations. In long chats, the app can summarize earlier messages to free up model context.
- **Voice and read aloud.** Speak with a holographic avatar or have a written reply read aloud. Choose your microphone, voice, and playback speed.

### Browser, terminal, and files

The **Side panel** button next to Downloads opens these tools.

| Tool | What it does |
| --- | --- |
| **Built-in browser** | Open sites in multiple tabs or preview your project's HTML pages inside the app. |
| **Review** | See what changed in project files before applying proposed edits. |
| **Terminal** | Open a terminal session in your project folder. |
| **Open file** | Browse project folders and view files. Select one or more items to move to the Recycle Bin. |

### Agents, skills, and tasks

- **Code mode.** Work in your project folder. Ask the model to plan, suggest changes, review files, or run commands with the permissions you set.
- **Agents and subagents.** Save profiles with different models and instructions. When your model supports tools, split a task into steps such as writing code and reviewing it.
- **Scheduling and notifications.** Schedule one-time or recurring tasks, view their history, and get results in Chat, a window, or a TXT file. Tasks keep running while the app is open or in the system tray.
- **Skills, search, and MCP.** Add reusable instructions, search the web, and connect external tools through MCP. Choose which tools the assistant can use and which require your approval.
- **Plugins in Chat and Code.** Connect an installed Remotion project to open previews and export video or images. REA provides tools for inspecting applications and binary files.

### Content creation

- **Images.** Generate images from a description, edit existing images, crop, and upscale.
- **Video and audio.** Create videos, animate images, extend clips, generate music, or use character, motion, and lip-sync tools.
- **Gallery and ComfyUI workflows.** View your creations and import ComfyUI workflows. Some options require specific models, additional components, or a configured service.

### Integrations, access, and maintenance

- **Messaging and connected services.** Under **Skills → Connectors**, find Telegram, WhatsApp, Gmail, Google Drive, Google Calendar, Facebook Pages, Instagram professional accounts, LinkedIn, YouTube, and TikTok. Each connection has its own permissions and available actions.
- **Mobile access.** Pair your phone for remote access and choose what it can do. Other programs can use your models through the **Local API**.
- **Downloads and performance.** Track transfers, choose a model directory, and monitor CPU, memory, and GPU usage. Use **Benchmark** to measure local model speed.
- **Backups and updates.** Import, export, and restore conversations from Settings. The app notifies you about new versions and asks for confirmation before installing.
- **Radio and shortcuts.** Listen to online radio from the status bar and open side-panel tools with keyboard shortcuts.

## Screenshots

The screenshots show the Brazilian Portuguese interface and a demo conversation.

### Main screen

![Main screen with the conversation list, an example reply, and the model selector](docs/screenshots/bionic-tela-principal.png)

### Voice

![Voice screen with a holographic avatar and the Start button](docs/screenshots/bionic-tela-voz.png)

### Create

![Create screen with image, video, and music tools, the prompt box, and the model selector](docs/screenshots/bionic-tela-criar.png)

## Built with

| Layer | Technology |
| --- | --- |
| Desktop shell | [Tauri 2](https://tauri.app) + [Rust](https://www.rust-lang.org) |
| Frontend | React, TypeScript, Vite |
| Local inference | llama.cpp engine, GGUF models, [Ollama](https://ollama.com), LM Studio |
| Agent tooling | [Model Context Protocol (MCP)](https://modelcontextprotocol.io), skills, schedules |
| Media | ComfyUI workflows, Remotion video projects, faster-whisper speech-to-text |

## Development

Requires Node.js 22+, Rust, and the Tauri 2 prerequisites.

```sh
git clone https://github.com/ronnepereira/BionicLLM-Studio.git
cd BionicLLM-Studio
npm ci
npm run dev
npm run tauri dev
```

The app also compiles for Linux and macOS from source (experimental).

See [how to contribute](CONTRIBUTING.md), [how to prepare a release](docs/PUBLICACAO-GITHUB.md), and [how to report a vulnerability](SECURITY.md).

## License and credits

[AGPL-3.0-only](LICENSE). See the [upstream credits](third-party/UPSTREAM-NOTICE.md) and [third-party notices](third-party/).

## Support development

Enjoying BionicLLM Studio? Support development by buying me a coffee.

[![BUY ME COFFE](https://img.shields.io/badge/BUY%20ME%20COFFE-FFC439?style=for-the-badge&logo=paypal&logoColor=003087)](https://www.paypal.com/donate/?business=ronne.pereira%40gmail.com&item_name=Apoio%20ao%20BionicLLM%20Studio&currency_code=BRL)
