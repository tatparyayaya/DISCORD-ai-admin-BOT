# AI-Powered Discord Server Administrator Bot

An intelligent, conversational Discord Server Administrator powered by **Google Gemini (`@google/genai`)** and **Discord.js v14**.  
Simply mention `@BotName` (or reply to one of its messages) in **English, Hindi, or Hinglish**—the AI understands your intent, validates permissions & role hierarchy, executes multi-step Discord API operations, asks for button confirmation on destructive actions, remembers conversation context, and reports verified results naturally.

---

## Features

- **Natural-Language Understanding (English / Hindi / Hinglish)**: Understands casual phrasing, typos, abbreviations, and multi-step requests without rigid slash-command syntax.
- **26 Registered Discord Admin Actions** across Server, Channels, Categories, Roles, Members, Moderation, Permissions, Voice, and Messaging.
- **Conversational Context Memory**: Remembers recent turns and active entities (`"it"`, `"that role"`, `"that channel"`, `"him"`) scoped per `(server, channel, user)`.
- **Owner-Level Security**: Only `OWNER_ID` (and optional `AUTHORIZED_USER_IDS`) can control the bot; untrusted messages/topics/attachments are isolated against prompt injection; secrets are automatically redacted from logs and replies.
- **Confirmation Gate for Destructive Actions**: Deleting channels/roles, kicking, banning, mass role changes, bulk deleting messages, and granting `Administrator` require clicking **Confirm** / **Cancel** buttons locked to the requesting owner.
- **Audit Logging & Verification**: Pre-flight permission + role hierarchy checks, ambiguity detection (asks when multiple members/roles/channels match), post-execution state verification, and JSONL logs in `logs/audit.log`.

---

## Official Discord API Limitations (Transparency)

- **Bot accounts cannot bypass role hierarchy**: Even with `Administrator`, Discord forbids a bot from editing/deleting/assigning roles positioned at or above the bot's own highest role, or moderating the Server Owner. Place the bot's role near the top of **Server Settings → Roles**.
- **Bulk message deletion**: Discord only allows bulk-deleting messages younger than **14 days** (2–100 messages at a time).
- **Server descriptions**: Discord only allows setting a server `description` on **Community / Discoverable** servers.
- **Editing messages**: Bots can only edit messages they authored themselves.
- **Temporary channels**: Discord has no native auto-expiring channel type, so the bot creates an official channel and schedules automatic deletion after the requested duration (while the bot process stays online).

---

## 1. Configure Google Gemini API

1. Go to [Google AI Studio](https://aistudio.google.com/).
2. Sign in with your Google account and open **API Keys**.
3. Click **Create API key** and copy the key for `GEMINI_API_KEY`.
4. (Optional) Adjust `GEMINI_MODEL` in `.env` if you want a specific model (the bot includes automatic fallback across `GEMINI_FALLBACK_MODELS` if a model hits quota or is unavailable).

---

## 2. Configure Discord Developer Portal & Gateway Intents

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and select your application (or click **New Application**).
2. Go to the **Bot** tab:
   - Click **Reset Token** and copy your token into `DISCORD_BOT_TOKEN` in `.env`.
   - Scroll to **Privileged Gateway Intents** and enable:
     - **Server Members Intent** *(required to list/find members, check who has no roles, and resolve names)*
     - **Message Content Intent** *(required to read natural-language instructions when you mention or reply to the bot)*
   - *(Presence Intent is NOT required.)*
3. Click **Save Changes**.

### Find Your Discord User ID (`OWNER_ID`)
1. Open Discord → **User Settings** → **Advanced** → enable **Developer Mode**.
2. Right-click your own username/profile → **Copy User ID**.
3. Paste that 17–20 digit ID as `OWNER_ID=` in `.env`.

---

## 3. Invite the Bot with Required Permissions

1. In the Discord Developer Portal, go to **OAuth2 → URL Generator**.
2. Under **Scopes**, check:
   - `bot`
3. Under **Bot Permissions**, check **Administrator** *(recommended for full server management)*, **OR** select all granular permissions:
   - `Manage Server`, `View Audit Log`, `Manage Channels`, `Manage Roles`, `Manage Nicknames`
   - `Kick Members`, `Ban Members`, `Moderate Members` (timeouts)
   - `Create Instant Invite`, `View Channels`, `Send Messages`, `Send Messages in Threads`
   - `Manage Messages`, `Embed Links`, `Read Message History`, `Mention Everyone`
   - `Connect`, `Move Members`, `Mute Members`, `Deafen Members`
4. Open the generated URL in your browser, select your server, and authorize.
5. **Important**: In your Discord Server → **Server Settings → Roles**, drag the bot's role **above** any roles you want the bot to assign, edit, delete, or moderate.

---

## 4. Installation & Running Locally

### Prerequisites
- **Node.js 20+** (LTS recommended; tested with Node.js v26)

### Install & Test
```bash
npm install
npm test
```

> **Windows PowerShell Note**: If PowerShell blocks `npm` scripts with an `UnauthorizedAccess` / `ExecutionPolicy` error, either run `npm.cmd install` / `npm.cmd test`, or run once in PowerShell:
> ```powershell
> Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
> ```

### Configure Environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Fill in `DISCORD_BOT_TOKEN`, `GEMINI_API_KEY`, and `OWNER_ID`.

### Run the Bot
```bash
npm start
```
For auto-reload during development:
```bash
npm run dev
```

---

## 5. Keeping the Bot Online 24/7 (Hosting)

Because this bot uses Discord Gateway WebSockets (and tracks temporary channel timers & confirmation buttons in memory), host it on a persistent Node.js runner rather than serverless functions:

- **VPS / Cloud VM (Ubuntu, DigitalOcean, Oracle Cloud, AWS EC2)** with **PM2**:
  ```bash
  npm install -g pm2
  pm2 start src/index.js --name discord-admin-ai
  pm2 save
  pm2 startup
  ```
- **Railway / Render / Fly.io / PebbleHost / Pterodactyl**:
  - Set `DISCORD_BOT_TOKEN`, `GEMINI_API_KEY`, and `OWNER_ID` in the platform's Environment Variables dashboard (never upload `.env` to GitHub).
  - Start command: `npm start`
  - Ensure only **1 instance/replica** runs so events and confirmations are never duplicated.

---

## 6. Architecture Overview

```
src/
├── index.js                      # Application bootstrap & graceful shutdown
├── config/env.js                 # Environment validation & defaults
├── utils/                        # Logger (with secret redaction), retry backoff, color parser
├── security/                     # Owner auth, anti-injection, permissions, audit log, Confirm/Cancel UI
├── memory/conversationStore.js   # Per-(guild, channel, user) history & entity memory
├── discord/
│   ├── client.js                 # Discord.js Client & Gateway Intents
│   ├── resolvers.js              # Ambiguity-aware member, role, channel & category resolvers
│   ├── permissionsMap.js         # Human aliases & presets -> Discord PermissionFlagsBits
│   ├── tempChannels.js           # Bot-managed temporary channel TTL scheduler
│   └── actions/                  # Extensible Discord action registry (server/channel/role/member/voice/message)
├── ai/                           # @google/genai client, system prompt, tool declarations
├── engine/executor.js            # Multi-step tool loop, validation, confirmation gate & verification
└── handlers/                     # Mention/reply listener & button interaction handler
```
