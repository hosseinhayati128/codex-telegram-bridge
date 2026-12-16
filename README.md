# Codex Telegram Bridge

Control selected local Codex Desktop chats from a paired Telegram account. The bridge provides chat navigation, final replies, optional progress, files, effort settings, and supported native questions and approvals.

Choosing a chat with its button or `/use` sends its latest published answer with download buttons for allowed local files. `/last` uses the same preview. The chosen chat stays selected if its latest reply is temporarily unavailable.

## Ubuntu Desktop

Install the official ChatGPT desktop app, Node.js 24.5 or later, and bubblewrap. From this checkout, run `node --use-env-proxy ubuntu/setup.mjs`. The installer prompts for an existing local chat and pairs the bot. Follow the [Persian setup guide](README-Ubuntu.fa.md) from the setup step onward.

Use one active service per Telegram bot token. The Ubuntu doctor checks live service and desktop connectivity. Ubuntu Desktop and keyring compatibility still need validation on the target machine.

## Ubuntu startup and app updates

After setup, run `node ubuntu/refresh.mjs` once. It installs a user-level `chatgpt.desktop` entry, so the normal ChatGPT icon uses `start-codex`; the system desktop file is unchanged. Fully quit an already-running app once, then reopen it. Opening another window of an existing unbridged process cannot enable the bridge.

The launcher runs the same preflight on later starts. It repairs a removed App Tools cache path using the installed package and keeps the existing bot pairing, chats, proxy service override, and language/model preferences. If the bundled CLI changes, preflight accepts a new fingerprint only for a protected root-owned file listed by the ChatGPT package, after sandbox-isolation, initialization, and read-only model-list checks pass. Custom executables are not accepted automatically. This is a startup compatibility check; unsupported native request shapes still stay on the desktop.

`node ubuntu/doctor.mjs` now distinguishes missing adapters, changed CLI fingerprints, and a missing live desktop link. It prints a recovery command instead of reporting only that Codex is unavailable. Stale sockets are discarded; the service never guesses another socket to send commands to.

To undo the icon integration, restore `private/chatgpt.desktop.before-bridge` to `~/.local/share/applications/chatgpt.desktop` if a prior user entry was backed up. Otherwise remove only that user desktop entry. The system app launcher remains available through `chatgpt`.

## Model selection

Open `/menu` → Settings → Model, or send `/model`, to choose a model for the displayed chat. The saved override applies from its next Telegram text or file message; changing the preference does not run a model turn. Choices come from Codex’s local visible model catalog. An incompatible saved effort override is cleared, and `/effort` shows compatible levels. Use the Codex-default button or `/model default` to stop overriding the current chat setting. The desktop validates model access when a message is sent.

## Bot language

Open `/menu` → Settings → Bot language and choose **فارسی** or **English**. Persian remains the default. The saved choice applies to this bot’s menus, help, notices, and approval controls across chats. ChatGPT replies, chat titles, original questions/options, and file contents keep their own language. Previously sent Telegram messages keep their original text.

## Project output directories

Grant additional report directories to a project through `outputRootsByWorkspace` in the local `bridge-config.json`. Map the absolute workspace path (the chat's `cwd`) to an array of absolute local physical output directories. For example:

```json
{
  "outputRootsByWorkspace": {
    "C:/work/project": ["C:/exports/project"]
  }
}
```

On Ubuntu, use the machine's own paths instead:

```json
{
  "outputRootsByWorkspace": {
    "/home/alice/work/project": ["/home/alice/exports/project"]
  }
}
```

The setting is optional; existing configurations keep working. Regular files inside the workspace already use its existing permissions. Add a grant when the project exports files outside its workspace or through a directory alias. The local `bridge-config.json` is ignored by Git, so updating the checkout does not copy another machine's drive letters, home directory or grants.

Every current and future chat with that exact normalized workspace path can offer its linked output files for download, including PDFs, CSVs and ZIPs. Windows paths are case-insensitive; Ubuntu paths are case-sensitive. Nested workspaces and other projects do not inherit grants. Grant only the project's export directories; do not grant an entire drive or Downloads directory. The existing `outputRootsByThread` map remains available for additional per-chat exceptions, and download buttons remain bound to their originating chat.

Workspace directory aliases are accepted only when the resolved file lies in a configured physical output root for the workspace or chat. File symlinks, chained directory aliases, private files and network targets stay blocked.

On Windows, Codex file links such as `/C:/work/project/report.zip` use the same local-file permissions and download ticket as `C:/work/project/report.zip`. This Windows link normalization also applies to `/get` and local images; Ubuntu paths keep their native interpretation.

If Codex rate limits a chat's history, the bridge waits one minute before reading that chat again. Other chats and menus keep working; commands are never replayed automatically.

File and photo uploads have a 90-second deadline. Normal bot requests keep their shorter deadlines. An upload with no acknowledgement is not retried automatically; use a fresh download button to request another attempt.

## Windows source

The Windows launcher, broker, supervisor, and installation helpers are retained as source. Fresh Windows provisioning requires local Codex paths, a qualified build, and locally prepared DPAPI pairing files. The installed Windows configuration is machine-specific.

On Windows, the service and relay rediscover the registered Codex Store package at startup. If an app update removes the saved CLI or App Tools adapter, the service also retries discovery when reconnecting. A changed CLI is accepted only from the registered OpenAI.Codex Store package under WindowsApps after a Windows sandbox command, app-server initialization, and a read-only model-list check succeed. The refresh affects the running configuration, so the installation receipt and rollback hashes remain valid. Custom CLI installations use their explicitly qualified configuration.

## Tests

For Windows, build the supervisor with `powershell -NoProfile -File .\build-supervisor.ps1` before qualification and installation. It uses the Windows application subsystem so the scheduled background service does not open a terminal window. The CLI shim and pipe helpers still use console I/O for their protocols.

Run `node --test`. The Unix socket and credential-permissions test runs on Linux.
