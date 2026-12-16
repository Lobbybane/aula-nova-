# NOVA75 Configurator (unofficial)

A browser-based configurator for the **AULA NOVA75** keyboard over WebHID. It is
plain HTML, CSS and JavaScript with no build step and no dependencies.

> Unofficial. Not affiliated with or endorsed by AULA. Use at your own risk.

## Status: version 1, step 1 of 4

| Step | What | State |
|---|---|---|
| 1 | Connect over USB, show the device ID and interfaces | **built. Sends nothing to the keyboard** |
| 2 | Read current settings and lighting (read-only) | next |
| 3 | Export a backup file | later |
| 4 | Lighting effect, colour, brightness, speed | after the reads are confirmed on hardware |

Not planned for version 1: firmware flashing (never), screen uploads (later,
and capped at 107 frames), key remaps and macros.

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
- Step 1 only opens the two vendor interfaces so that it can log anything the
  keyboard sends. It never transmits.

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

## Log panel

Every packet sent (TX) and received (RX), connection events, descriptor
details and check results are logged. Use **Copy** or **Save .txt** to share it.
The saved text includes your browser's user-agent string.

## Files

- `index.html`, `style.css`: the page
- `js/app.js`: UI and connection flow
- `js/identity.js`: expected identity (from DEVICE.md) and the checks
- `js/hid.js`: interface and report-descriptor summaries (sends nothing)
- `js/log.js`: the packet log

## Credits

Protocol knowledge comes from [codila125/nova75](https://github.com/codila125/nova75)
(MIT), which builds on [parsiya/f108-pro](https://github.com/parsiya/f108-pro) (MIT).
[hachoangde13/open-aula](https://github.com/hachoangde13/open-aula) served as a
design reference only. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Keep
that file if you redistribute this app: the MIT notice requires it.
