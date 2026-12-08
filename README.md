# Mail-Archiver Add-on for Thunderbird (Manifest V3)

Universal, self-hostable **Thunderbird MailExtension** (Thunderbird 128 ESR+) for **[s1t5/mail-archiver](https://github.com/s1t5/mail-archiver)** instances – search, preview, download attachments / `.eml` and reply directly inside Thunderbird without switching to a browser.

## Direct Download (with Automatic HTTPS Updates)

- **Latest XPI (`v2.5.0`):** [mail-archiver-thunderbird.xpi](https://raw.githubusercontent.com/sf1976/TBMailArchiverAddOn/main/dist/mail-archiver-thunderbird.xpi)
- **Auto-Update Manifest:** [`dist/updates.json`](https://raw.githubusercontent.com/sf1976/TBMailArchiverAddOn/main/dist/updates.json)

Once installed, Thunderbird automatically checks `dist/updates.json` over GitHub HTTPS and updates the add-on while keeping all user settings intact.

## Features
- **Dedicated Thunderbird Space** in the left Spaces toolbar (customizable display name)
- **Universal & Fully Configurable:**
  - API Server URL (`http://` or `https://`), optional separate HTTPS Web-Portal URL (for AD/OIDC API-key login)
  - Custom API path prefix (`/api/v1`), Auth header name & prefix, request timeout
  - Page size, default sort order, default direction, auto-load on open, plain-text preference
  - Own email address(es) for *Reply All* CC filtering, configurable reply/forward prefixes (`Re:`/`AW:`, `Fwd:`/`WG:`), quote toggle
  - **JSON Template Export/Import:** Export a company template *without* personal API key so colleagues can import server settings with one click
- **Fast Search for 10,000+ Results:**
  - Real request cancellation (`AbortController` bridged to background fetch), LRU cache for search pages, refined scans & email details (0 ms instant paging/re-opening)
  - Background prefetching of next page and adjacent emails, parallel batch scanning with live progress updates & *"Scan more results"* pagination
  - Direct page-jump input (`« ‹ [1] / 500 › »`), skeleton loaders, optimistic header preview & large-result quick-narrow hints
- **Full Dark Mode Support:**
  - Automatic detection of Thunderbird's active theme (`browser.theme`) and OS color scheme (`prefers-color-scheme`), plus manual Light / Dark / System toggle
  - Consistent dark styling across all lists, inputs, dropdowns, scrollbars, badges, options & plain-text view, plus automatic eye-friendly dark HTML mail preview (toggleable to original colors per email)
- **Advanced Search Syntax:**
  - `"exact phrase"` – exact phrase match
  - `-term` / `-"exact phrase"` – exclude terms or phrases
  - `from:` / `-from:`, `to:` / `-to:`, `subject:` / `-subject:`
- **Native Thunderbird Compose Integration:** New email to sender, Reply, Reply All, Forward, Copy sender, Download attachments & `.eml`
- **Safe Sandboxed Preview:** HTML emails rendered inside `<iframe sandbox="">`

## Installation
1. Download [`mail-archiver-thunderbird.xpi`](https://raw.githubusercontent.com/sf1976/TBMailArchiverAddOn/main/dist/mail-archiver-thunderbird.xpi).
2. In Thunderbird: **Tools → Add-ons and Themes → Gear icon → Install Add-on From File…**
3. Open the add-on settings, enter your Mail-Archiver URL and personal Read-Only API key (or import a JSON template), click **Test Connection** and **Save**.

## Enterprise / GPO Deployment (`policies.json`)
See [`dist/policies.example.json`](dist/policies.example.json).

## Build & Test
```bash
node --test tests/unit.test.mjs
bash scripts/build-xpi.sh
```
