# NOVA75 Configurator (unofficial)

A browser-based configurator for the **AULA NOVA75** keyboard over WebHID. It is
plain HTML, CSS and JavaScript with no build step and no dependencies.

> Unofficial. Not affiliated with or endorsed by AULA. Use at your own risk.

## Status: version 1, step 5

| Step | What | State |
|---|---|---|
| 1 | Connect over USB, show the device ID and interfaces | done; confirmed on a real NOVA75 (Windows) |
| 2 | Read the current settings and lighting, and download a backup | done; device info confirmed on a real NOVA75 |
| 3 | Screen: upload a GIF, cropped to 240 × 135, up to 107 frames | built; to be confirmed on a real NOVA75 |
| 4 | Lighting: built-in effect, colour, brightness, speed, direction | built; to be confirmed on a real NOVA75 |
| 5 | Keys (normal and Fn layers), macros, keyboard settings and the screen clock | built; to be confirmed on a real NOVA75 |

Firmware flashing will never be part of this tool.

## Using it

The main screen shows your keyboard. Once you connect, the page reads the
keyboard's lighting and settings by itself (read-only) and shows them on the
picture and the cards below it. **Save backup** downloads them as a file.

**Screen** (the *Upload a GIF* button, or `#/screen`) puts your own GIF or
picture on the keyboard's 240 × 135 screen:

1. Choose or drop a GIF, PNG, JPEG or WebP file. It is decoded in the browser
   (WebCodecs `ImageDecoder`), so the file never leaves your computer.
2. Crop it: drag to move it and scroll or use the slider to zoom. The bright
   box is exactly the 240 × 135 screen. Turn it left or right, mirror or flip
   it, and choose **Fill the screen** (crop) or **Show the whole picture**
   (with a background colour of your choice). The preview beside it plays at
   the real speed, in the screen's 16-bit colour.
3. Look: brightness, contrast and colour (saturation) sliders; **Sharp
   pixels** for pixel art; **Smooth gradients** adds ordered dithering so
   gradients don't band on the 16-bit screen.
   Frames and timing: choose the start and end frame, play forwards,
   backwards or back and forth, and either keep the GIF's own timing at ¼× to
   4× speed or give every frame the same time (30–500 ms). If the result is
   over 107 frames it is trimmed, either to 107 spread across the whole
   animation (the default; one loop keeps its length) or to the first 107.
   Frame times stay within the official driver's 30–500 ms.
4. **Upload to keyboard** asks for confirmation, then sends it. A full-length
   GIF is 1,693 blocks of 4 KB. After the upload the keyboard saves it, showing
   a progress bar on its screen. If your picture doesn't appear, switch the
   screen to its custom picture with the knob or the screen's menu.

**Your GIFs** (at the top of the Screen page) keeps every GIF you send, so
you can switch back to one: point at it to play it, then **Send to keyboard**.
The keyboard holds only the picture it shows, so they're kept in this browser
(IndexedDB, about 0.1–7 MB each) and never leave your computer. What's kept is
the exact data that was sent, so sending it again puts back exactly the same
picture, through the same checks as any upload (1–107 frames). Sending the
same GIF twice keeps one copy. **Delete** (click twice) removes one; clearing
this site's data in the browser removes them all.

**Edit** (or clicking a GIF's thumbnail, or the GIF on the home keyboard's
screen) opens it in the editor with the original file and the settings it was
sent with: crop, turn, look, frames and speed. Uploading sends the changed
version as a new entry; the earlier one stays. GIFs sent before originals were
kept (release 2026.12.17-2) open as they were sent, at 240 × 135, with neutral
settings, since their crop and look are already in the pictures.

**Use a timing test instead** (step 1) loads a made-up animation, the numbers
1 to 20 at 125 ms each, to check that the keyboard plays at the speed the page
shows under *One loop*: about 2.4 s at 1× and 10 s at ¼×. The page sends each
frame's time as one byte in 20 ms steps (as nova75 and f108-pro document).

On a real NOVA75, numbered frames showed the keyboard plays every frame but
shows each one for about 0.04 s whatever time it's sent (¼× and fixed 500 ms
both played a 22-frame GIF in under a second). So **Repeat frames so the
keyboard plays slower** (step 4, on by default) sends a frame that should show
longer several times, about one copy per 40 ms, up to the keyboard's 107 frames
in all; each copy keeps its share of the time, so the loop is still right if a
keyboard does use the times. Step 4 says how long one loop will take on the
keyboard. Repeats make uploads longer (107 frames is about 4 minutes).

**Number the frames** (step 4, Testing) prints each frame's number and the time
it should show (for example "7/22" and "0.28 s") in the top-left corner of every
frame, to see on the keyboard whether it shows every frame and for how long.
It's off by default and changes only the pictures, not how they're sent.

The factory animation can't be read from the keyboard, so it can't be backed
up or put back by this page.

**Lighting** (the *Change lighting* button, or `#/lighting`) sets one of the
keyboard's 19 built-in effects, or turns the backlight off:

1. Effect: grouped into steady, moving and ones that react to typing. The
   keyboard picture above shows a rough animated preview (with a Pause
   button; it starts paused if your system asks for reduced motion).
2. Colour: rainbow, or one colour from the colour picker or the quick colours.
3. Brightness and speed, each in the keyboard's six levels (0–5), and the
   direction for effects that move across the board.
4. **Apply to keyboard** sends it, then reads the lighting back to check the
   keyboard stored exactly what was sent. **Use the factory lighting** sets the
   controls back to the factory look (rainbow Rolling, brightness 5, speed 3).

Per-key colours and real-time lighting are not part of this tool yet.

**Following the keyboard.** The keyboard doesn't tell the computer when its
lighting is changed with its own Fn shortcuts. So while Home or Lighting is open
(and the tab is in front), the page reads the lighting again every 5 seconds,
with the same read-only `04 18` → `04 12` → `04 02` read it does at startup, and
when the tab comes back into view. A change updates the keyboard picture and the
Lighting controls (choices you haven't applied are kept). These reads go in the
log only when the lighting changed or a read failed. **Follow changes made on
the keyboard** on the Lighting page turns it off. Whether the keyboard reports a
Fn change straight away depends on when its firmware saves it; that's still to
be confirmed on a real NOVA75.

**Keys and macros** (the *Change keys* button, or `#/keys`):

1. Pick **On its own** or **With Fn held**, then click a key on the picture.
   Fn itself can't be changed, so you can't lock yourself out of the Fn layer.
2. Choose what it should do: its normal job, another key or a shortcut (for
   example Ctrl + C), a music or volume control, or run a macro (once, or up to
   9 times). Changed keys are highlighted; a dashed outline means not saved.
3. **Save keys** writes the whole layer. The normal layer is then read back
   and compared. The keyboard can't report its Fn layer, so the page shows what
   you last saved from this browser, and saving the Fn layer replaces every
   Fn-layer change, including any made with other software.
4. **Macros**: **New macro** builds one from steps: type text (US English
   layout), press keys (with Ctrl, Shift, Alt or Win), and pause. **Save
   macros** writes them all and reads them back. A macro saved on the keyboard
   can then be given to a key. A macro that a key uses can't be deleted until
   that key is changed. Macros made with other software are listed and can be
   deleted or kept, but not edited.

**Keyboard settings** (the *Change settings* button, or `#/settings`):

- **Set the clock** sets the keyboard screen's clock to this computer's time.
- **Sleep after** (never, 1, 5 or 30 minutes, on battery), **key response**
  (1 fastest to 5), and locks for the Windows key, Alt+Tab and Alt+F4.
  **Save settings** writes them and reads them back. Nobody has confirmed yet
  that the sleep timer and the locks take effect on a NOVA75, so check after
  saving.

**Home keyboard.** The keyboard picture plays the lighting effect read from
the keyboard (a rough preview; a keyboard still on its factory setting shows
the factory rainbow wave), and its screen shows the last picture sent from this
browser (from Your GIFs; **Switch GIF** on the Screen card goes there). The
keyboard can't send
its screen back, so if it was changed another way the picture may be out of
date. **Pause animation** stops both; they start paused if your system asks for
reduced motion.

**Light and dark.** The page follows your system's light or dark setting. The
**Light mode** / **Dark mode** button at the top switches to the other one and
remembers it in this browser; switching back to match your system clears the
choice, so the page follows the system again.

**Connecting.** Once you've picked the keyboard, the page connects by itself
on reload and when the keyboard is plugged back in, as long as the browser
still has permission. The NOVA75 has no USB serial number (`iSerialNumber = 0`
in nova75's DEVICE.md), and Chrome and Edge only remember devices with one, so
after unplugging the keyboard or restarting the browser you have to click
**Connect** and pick it again.

**Technical details** (top right, or `#/details`) has the safety checks, the
check result for each read, the USB interfaces, remaps and macros, and the
packet log with **Copy** and **Save .txt**.

## Safety rules built in

- The app checks the device against `docs/DEVICE.md` from
  [codila125/nova75](https://github.com/codila125/nova75). It checks VID
  `0x0C45`, PID `0x800A`, the product name `AULA-NOVA75` (Linux shows
  `SONiX AULA-NOVA75`), the 64-byte configuration feature report on usage page
  `0xFF13`, and the 64/4096-byte screen interface on `0xFF68`. If any of these
  fail, the app stops and will neither read nor write.
- A board whose name contains "NOVA75" but fails a check (for example an
  **ALT FN** edition, which the docs don't cover) is reported as an unknown
  variant, and the app stops in the same way.
- If the keyboard is in firmware-update (ISP) mode (`0C45:7140` / `0C45:7141`),
  the app doesn't open it at all.
- Outside its writes, the protocol layer refuses any packet except begin
  (`04 18`), apply (`04 02`) and the six read commands (`04 05`, `04 16`, `04 12`, `04 22`,
  `04 10`, `04 14`). Every read is closed with `04 02`, even if it fails, so
  the keyboard isn't left in an open transaction.
- If the keyboard answers begin with `04 18 00 ff` (busy, seen on a real board
  right after a full read), the app waits and asks again up to four times
  (0.25 s, 0.5 s, 1 s, 2 s) before stopping.
- There are six writes: the screen upload, the lighting effect, the function
  settings, the clock, a key layer and the macros. Each can only be sent from
  inside its own code, and while one is running the protocol layer accepts
  only the exact packets that write prepared, in order. All stay locked until
  the identity checks pass and the last read of the settings checked out. Every
  write is checked byte by byte before anything is sent, and if its command
  isn't acknowledged, no data is sent and the transaction is closed with
  `04 02`. Each one follows nova75's code (verified there on a NOVA75).
  `04 38` (firmware) and `04 AB` are never sent.
- The lighting effect is `04 18` → `04 13` (with `01` in byte 8) → one data
  packet → `04 02` → `04 F0`, as in nova75's `light.rs` (verified there on a
  NOVA75). The data packet is checked byte by byte first: effect 0–19 only (not
  the per-key `0x80` mode), levels 0–5, flags 0 or 1, reserved bytes zero and
  the `AA 55` trailer. If `04 13` isn't acknowledged, no data is sent and the
  transaction is closed with `04 02`. Afterwards the lighting is read back with
  `04 12`; if it differs from what was sent, all changes lock until a read
  passes.
- Function settings: `04 18` → `04 17` → one data packet → `04 02`, as in
  `settings.rs`. Only the documented fields are set (Alt+Tab, Alt+F4 and Win
  locks 0/1, sleep 0–3, key response 1–5); the Fn-switch byte is kept as read,
  every other byte is zero, and the `AA 55` trailer is added. The settings are
  read back with `04 16` and must match exactly.
- Clock: `04 18` → `04 28` → one data packet (date and time, with the `5A`
  marker and trailer) → `04 02`, as in `clock.rs`. Its reply is compared with
  what was sent.
- Keys: `04 18` → `04 11` (normal) or `04 27` (Fn) → nine data packets (the
  576-byte table) → `04 02` → `04 F0`, as in `remap.rs`. Every slot is checked
  first: only real keys, never Fn, only key/shortcut (`02`), media (`03`) and
  macro (`06`, up to 9 loops) slots, and only keys from the page's list. A slot
  set by other software is only allowed if it is exactly what the keyboard
  already holds. The normal layer is read back with `04 10` and must match.
- Macros: `04 19` → `04 15` → the macro area, whole 64-byte packets → `04 02`,
  as in `macros.rs`. The buffer is checked first: at most 3,072 bytes and the
  keyboard's 2,700 size limit, a valid header, only key and pause events, and
  every key event followed by a pause of at least 10 ms (the firmware needs
  it). The area is read back with `04 14` and must match.
- The screen upload (`04 72`): uploading stays locked until the identity checks pass and the last
  read of the settings checked out. Before sending, the image is checked
  against the documented format: 1–107 frames, exactly the page count those
  frames need (at most 1,693), and the header layout. More than 107 frames
  would overwrite other data in the keyboard's flash, because the firmware
  doesn't check. Pages go as 4096-byte output reports on the screen interface,
  never as feature reports (nova75 notes those crash the firmware). Each page
  must be answered with `01 5a …`; any other reply, or three pages in a row
  with no reply, stops the upload, and `04 02` is still sent to close it.
- Each reply is checked against the documented format, such as trailers, value
  ranges and the VID/PID in the device info. The reads stop at the first reply
  that doesn't match, and writes will stay locked.
- There is one narrow exception. A keyboard that has never been set up with the
  official driver holds factory data, which has no `AA 55` trailer (and, for
  the function settings, starts `00 00` instead of `00 01`). That exact pattern
  is accepted and noted, and the values are still range-checked. Any other
  trailer still stops the reads.

## Use it

Open **https://lobbybane.github.io/aula-nova-/** in a desktop Chromium browser
(Chrome, Edge, Brave or Opera). Plug the keyboard in **by cable**, close the
official AULA software (on macOS it can hold the device exclusively), click
**Connect keyboard** and pick the AULA-NOVA75 entry.

WebHID only works on a secure page: `https://` or `http://localhost`.

### Turning on GitHub Pages (once)

There is no build step. In the repository, open *Settings → Pages*. Under
*Build and deployment*, set *Source* to **Deploy from a branch**, then choose
branch `main` and folder `/ (root)`, and save. The site appears at the address
above a minute or two later. The empty `.nojekyll` file stops Pages from
processing the files.

### Running it locally instead

Run a small server on the computer the keyboard is plugged into. Opening
`index.html` directly from a file doesn't work, because the browser blocks the
app's scripts.

```bash
python3 -m http.server 8000
```

On Windows use `py -m http.server 8000`. Then open http://localhost:8000.

### Linux: permissions

Chrome needs read/write access to the keyboard's `hidraw` nodes. Add a udev rule:

```bash
echo 'KERNEL=="hidraw*", ATTRS{idVendor}=="0c45", ATTRS{idProduct}=="800a", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-nova75.rules
```

```bash
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Then unplug the keyboard, plug it back in and reload the page.

## Backup file

**Current settings → Download backup** saves a `.json` file. For each section
it holds the raw bytes (one hex line per 64-byte packet) and the decoded
values. The keyboard can't report the Fn-layer remaps or the screen animation,
so the file doesn't include them.

## Releasing (avoiding stale pages)

GitHub Pages lets browsers keep files for 10 minutes. A page whose old and new
script files are mixed can look as if nothing changed. Before each merge, stamp
a new version:

```bash
tools/release.sh 2026.12.21-3
```

This adds `?v=<version>` to the stylesheet, the entry script and every module
import, so a new release always loads fresh files. The version is shown in the
page footer, so you can check which one the browser has. If the footer still
shows the old version, press Ctrl+Shift+R. The page itself can be up to 10
minutes old.

## Log panel

Every packet sent (TX) and received (RX), connection events, descriptor
details and check results are logged. A screen upload logs one line per
4096-byte page with the keyboard's reply, and the first page's header bytes. A
lighting change logs its packets and the read-back check. Use **Copy** or **Save .txt** to share it.
The saved text includes your browser's user-agent string.

## Files

- `index.html`, `style.css`: the page
- `js/app.js`: UI and connection flow
- `js/identity.js`: expected identity (from DEVICE.md) and the checks
- `js/hid.js`: interface and report-descriptor summaries (sends nothing)
- `js/protocol.js`: feature-report transport, 35 ms pacing, framed reads (allow-list), busy retry and the six writes
- `js/screen.js`: screen format: frame choice, timing, RGB565 buffer and its checks
- `js/media.js`: opens GIFs and pictures in the browser
- `js/cropper.js`: the crop editor
- `js/screen-view.js`: the Screen page
- `js/lighting.js`: the built-in effects, the lighting packet and its checks
- `js/lighting-view.js`: the Lighting page
- `js/light-preview.js`: the simulated effect preview (Lighting page and home keyboard)
- `js/gif-history.js`: Your GIFs, kept in the browser
- `js/remap.js`, `js/macros.js`: key slots and the macro format, with their checks
- `js/keys-view.js`: the Keys and macros page
- `js/settings.js`, `js/settings-view.js`: settings and clock packets, and the Settings page
- `js/parse.js`: decoders and format checks for each read
- `js/reads.js`: runs the reads in order and builds the backup file
- `js/layout.js`, `js/keyboard.js`: the 80-key layout and the keyboard drawing
- `tools/release.sh`: stamps the release version into every file URL
- `js/log.js`: the packet log

## Credits

Protocol knowledge comes from [codila125/nova75](https://github.com/codila125/nova75)
(MIT), which builds on [parsiya/f108-pro](https://github.com/parsiya/f108-pro) (MIT).
[hachoangde13/open-aula](https://github.com/hachoangde13/open-aula) served as a
design reference only. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Keep
that file if you redistribute this app: the MIT notice requires it.
