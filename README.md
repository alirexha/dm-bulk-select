# DM Bulk Select

A browser extension for Instagram chats: tick the shared reels and posts, then copy their short links in one line.

![A chat with two shared pictures ticked and a bar with All, Mine, Theirs, Clear and Copy links](docs/screenshot.png)

The picture shows the extension on the test page in this repository, with a made-up chat. You can try a working demo at [alirexha.github.io/dm-bulk-select](https://alirexha.github.io/dm-bulk-select/).

## Install

It is not in the browser stores. You add it from a file.

### Zen, Firefox Developer Edition, Firefox Nightly

1. Open `about:config`, search for `xpinstall.signatures.required` and set it to `false`. The browser then accepts add-ons that Mozilla has not signed, so be careful which ones you add.
2. Download the `.xpi` file from the [latest release](https://github.com/alirexha/dm-bulk-select/releases/latest).
3. If the browser does not offer to add it by itself, open `about:addons`, click the gear, choose **Install Add-on From File** and pick the file.

The normal Firefox release refuses unsigned add-ons and ignores that setting. There you can only try it until the next restart: open `about:debugging`, click **This Firefox**, then **Load Temporary Add-on**, and pick the file. It needs Firefox 128 or newer.

### Chrome, Edge, Brave and other Chromium browsers

1. Download the `.zip` file from the [latest release](https://github.com/alirexha/dm-bulk-select/releases/latest) and unpack it into a folder you will keep.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and pick the folder.

The browser reads the extension from that folder, so do not delete it. To update, replace the files and press the reload button on the extension's card. It needs Chromium 111 or newer.

## Use

Open a chat at `instagram.com/direct/t/…` and point at a shared reel or post. A round box shows on its corner.

- Click a box to tick the share. **Shift+click** another box to tick everything between the two.
- **All**, **Mine** and **Theirs** tick every share, only what you sent, or only what you received. The first press walks up the whole chat, because Instagram keeps only the messages near the screen in the page. A long chat takes minutes. Keep the tab in view, because the walk waits while the tab is hidden.
- **Stop** or **Esc** ends the walk and keeps what it found. The message after the walk says how far back it went.
- **Copy links** puts the links on your clipboard in one line, oldest first:

  ```
  https://www.instagram.com/reel/CODE1/ - https://www.instagram.com/p/CODE2/ - https://www.instagram.com/reel/CODE3/
  ```

  Something shared twice gives one link, and the message says how many repeats were left out.
- **Clear** or **Esc** takes every tick away. Opening another chat does the same.

## What it does not do

- It does not tick story shares, story replies, profiles, photos sent directly, links to other sites or links typed as text.
- It does not download pictures or videos.
- It does not send, delete or change messages.
- If Instagram changes its page, the boxes may stop showing until the extension is updated.

## Privacy

- **It reads** the messages of the chat you have open: which ones are shared reels or posts, their links, their dates and which side sent them. It takes this from the page's own data, because the links are not in the visible page.
- **It sends** nothing. There is no network code in it. It cannot write a message or a reaction, and clicks on a box are stopped before Instagram's page sees them.
- **What Instagram does:** opening a chat can mark it as seen, with or without this extension. While All, Mine or Theirs walks up a chat, Instagram's own page loads older messages, the same as when you scroll by hand.
- **It keeps** nothing. There is no storage, no analytics, no update check and no server.
- **It asks for** access to `www.instagram.com` and for no other permission.

All of this is in one file you can read: [`extension/content.js`](extension/content.js).

## Build and test

`python pack.py` builds the `.xpi` and the `.zip` into `dist/`. The same source always gives the same bytes, so you can compare your own build with a release file.

The test runs the real extension on a local model of the page. It needs no account and no network, and it blocks every request that leaves the model:

```
pip install -r test/requirements.txt
playwright install chromium
python test/run.py
```

## Licence

[MIT](LICENSE). The two fonts of the website are under the SIL Open Font License, see [`docs/fonts/`](docs/fonts/).

This project is not affiliated with Instagram or Meta. Instagram is a trademark of Meta Platforms, Inc.
