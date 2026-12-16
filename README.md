# NOVA75 Configurator (unofficial)

A browser-based configurator for the **AULA NOVA75** keyboard over WebHID. It is
plain HTML, CSS and JavaScript with no build step and no dependencies.

> Unofficial. Not affiliated with or endorsed by AULA. Use at your own risk.

## Status: version 1, step 2

| Step | What | State |
|---|---|---|
| 1 | Connect over USB, show the device ID and interfaces | done; confirmed on a real NOVA75 (Windows) |
| 2 | Read the current settings and lighting, and download a backup | done; device info confirmed on a real NOVA75 |
| 3 | Screen: upload a GIF, cropped to 240 × 135, up to 107 frames | next |
| 4 | Lighting: effect, colour, brightness, speed | after the screen |
| 5 | Keys, macros and function settings, as in the official driver | later |

Firmware flashing will never be part of this tool.

## Using it

The main screen shows your keyboard. Once you connect, the page reads the
keyboard's lighting and settings by itself (read-only) and shows them on the
picture and the cards below it. **Save backup** downloads them as a file.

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
- This version can't change the keyboard. The protocol layer refuses any packet
  except begin (`04 18`), apply (`04 02`) and the six read commands (`04 05`,
  `04 16`, `04 12`, `04 22`, `04 10`, `04 14`). Every read is closed with
  `04 02`, even if it fails, so the keyboard isn't left in an open transaction.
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
tools/release.sh 2026.12.16-4
```

This adds `?v=<version>` to the stylesheet, the entry script and every module
import, so a new release always loads fresh files. The version is shown in the
page footer, so you can check which one the browser has. If the footer still
shows the old version, press Ctrl+Shift+R. The page itself can be up to 10
minutes old.

## Log panel

Every packet sent (TX) and received (RX), connection events, descriptor
details and check results are logged. Use **Copy** or **Save .txt** to share it.
The saved text includes your browser's user-agent string.

## Files

- `index.html`, `style.css`: the page
- `js/app.js`: UI and connection flow
- `js/identity.js`: expected identity (from DEVICE.md) and the checks
- `js/hid.js`: interface and report-descriptor summaries (sends nothing)
- `js/protocol.js`: feature-report transport, 35 ms pacing, framed reads (read-only allow-list)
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
