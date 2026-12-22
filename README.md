# BetterPinterest

A small browser extension that makes Pinterest nicer to use: dark mode, hiding
bars and pin menus you don't need, and keeping feed videos/GIFs playing.
Free, no account, no tracking. Works in **Chrome**, **Edge** and **Firefox**
(Firefox 142+).

## Install

Grab the file for your browser from the
[latest release](https://github.com/Cluarain/better-pinterest/releases/latest).

### Firefox

1. Download **`betterpinterest-firefox-signed-v*.xpi`**.
2. Open the downloaded file in Firefox (or drag it into a Firefox window).
3. Click **Add** to confirm.

The extension stays installed after you restart Firefox.

<details>
<summary>No signed <code>.xpi</code> in the latest release? (temporary install)</summary>

1. Download **`betterpinterest-firefox-v*.zip`** and unzip it to a folder.
2. Type `about:debugging#/runtime/this-firefox` in the address bar and press Enter.
3. Click **Load Temporary Add-on…**
4. Select `manifest.json` inside the unzipped folder.

Firefox removes temporary add-ons when it closes — repeat these steps next
time, or use the signed `.xpi` once it is available.
</details>

### Chrome / Edge

1. Download **`betterpinterest-chrome-v*.zip`** and unzip it to a folder.
2. Open `chrome://extensions` (or `edge://extensions` in Edge).
3. Turn on **Developer mode** in the top-right corner.
4. Click **Load unpacked** (top-left) and select the unzipped folder (the one
   that contains `manifest.json`).
5. Pin the extension: click the puzzle-piece icon in the toolbar → click the
   pin next to **BetterPinterest**.

> Chrome may show a "Disable developer mode extensions" notice when it starts.
> That is normal for extensions installed this way — don't click "Disable".

## Use it

1. Open [pinterest.com](https://www.pinterest.com) and **refresh the tab** after
   installing.
2. Click the **BetterPinterest** icon in your toolbar.
3. Flip the switches you want — changes apply instantly and are saved
   automatically.

| Toggle | What it does |
| --- | --- |
| **Dark mode** | Dark theme for Pinterest and the popup |
| **Hide left menu** | Hides the sidebar navigation |
| **Hide search bar** | Hides the top search bar |
| **Hide tabs bar** | Hides the tabs bar on the home feed |
| **Hide header info** | Hides the pin-type badge and carousel counter |
| **Hide hover info** | Hides the pin hover UI (quick-save and hover controls) |
| **Hide menu** | Hides the "⋯" more-options menu and interactions on pins |
| **Carousel autoplay** | Automatically advances carousel pins (adjustable interval in seconds) |
| **GIF autoplay** | Swaps static GIF previews for the original animated `.gif` |
| **Video autoplay** | Plays feed videos and bypasses Pinterest pause |

Each group header also has an **All** switch that turns the whole group on or
off at once.

## Troubleshooting

- **Nothing changed after installing** — refresh the Pinterest tab (F5).
- **A toggle stopped working after updating** — reload the extension on
  `chrome://extensions` (or `about:debugging#/runtime/this-firefox`) and
  refresh Pinterest.
- **Firefox extension disappeared after restart** — you installed it as a
  temporary add-on; use the signed `.xpi` instead.
- **Firefox says the add-on is not supported** — update Firefox to version 142
  or newer.

## Development

Working on the code, adding features, or cutting a release? See
**[README.DEV.md](./README.DEV.md)**.
