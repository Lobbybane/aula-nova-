# NOVA75 Configurator (unofficial)

A browser-based configurator for the **AULA NOVA75** keyboard over WebHID. It is
plain HTML, CSS and JavaScript with no build step and no dependencies.

> Unofficial. Not affiliated with or endorsed by AULA. Use at your own risk.

## Status: version 1, step 4

| Step | What | State |
|---|---|---|
| 1 | Connect over USB, show the device ID and interfaces | done; confirmed on a real NOVA75 (Windows) |
| 2 | Read the current settings and lighting, and download a backup | done; device info confirmed on a real NOVA75 |
| 3 | Screen: upload a GIF, cropped to 240 × 135, up to 107 frames | built; to be confirmed on a real NOVA75 |
| 4 | Lighting: built-in effect, colour, brightness, speed, direction | built; to be confirmed on a real NOVA75 |
| 5 | Keys, macros and function settings, as in the official driver | later |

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

**Use a timing test instead** (step 1) loads a made-up animation, the numbers
1 to 20 at 125 ms each, to check that the keyboard plays at the speed the page
shows under *One loop*: about 2.4 s at 1× and 10 s at ¼×. The page sends each
frame's time as one byte in 20 ms steps (as nova75 and f108-pro document), but
that hasn't been confirmed on a NOVA75's screen yet.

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
- Outside those two writes, the protocol layer refuses any packet except begin
  (`04 18`), apply (`04 02`) and the six read commands (`04 05`, `04 16`, `04 12`, `04 22`,
  `04 10`, `04 14`). Every read is closed with `04 02`, even if it fails, so
  the keyboard isn't left in an open transaction.
- If the keyboard answers begin with `04 18 00 ff` (busy, seen on a real board
  right after a full read), the app waits and asks again up to four times
  (0.25 s, 0.5 s, 1 s, 2 s) before stopping.
- There are two writes, the screen upload and the lighting effect, and each can
  only be sent from inside its own code. Both stay locked until the identity
  checks pass and the last read of the settings checked out.
- The lighting effect is `04 18` → `04 13` (with `01` in byte 8) → one data
  packet → `04 02` → `04 F0`, as in nova75's `light.rs` (verified there on a
  NOVA75). The data packet is checked byte by byte first: effect 0–19 only (not
  the per-key `0x80` mode), levels 0–5, flags 0 or 1, reserved bytes zero and
  the `AA 55` trailer. If `04 13` isn't acknowledged, no data is sent and the
  transaction is closed with `04 02`. Afterwards the lighting is read back with
  `04 12`; if it differs from what was sent, all changes lock until a read
  passes.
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
tools/release.sh 2026.12.16-8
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
- `js/protocol.js`: feature-report transport, 35 ms pacing, framed reads (allow-list), busy retry, screen upload, lighting effect
- `js/screen.js`: screen format: frame choice, timing, RGB565 buffer and its checks
- `js/media.js`: opens GIFs and pictures in the browser
- `js/cropper.js`: the crop editor
- `js/screen-view.js`: the Screen page
- `js/lighting.js`: the built-in effects, the lighting packet and its checks
- `js/lighting-view.js`: the Lighting page and its preview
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
