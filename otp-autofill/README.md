# OTP Autofill

macOS-style one-time-code autofill for GNOME Shell 50. When a sign-in code
arrives, it is copied to the clipboard straight away and a banner shows it:

    482 913  ·  copied
    From amazon.de. Paste with Ctrl+V, or click “Fill in”.      [Fill in]

**Fill in** types the code into whatever field had focus (works for single
boxes and for the 6-separate-boxes kind). Stay on the website, press Ctrl+V
or click the button.

## Where codes come from

- **Thunderbird** (deb, snap, flatpak, Betterbird): new mail is appended to
  the offline store `<profile>/ImapMail/<server>/INBOX`; the extension watches
  those files and parses only the new bytes. Needs "Keep messages for this
  account on this computer" (Thunderbird's default). Mail older than 15
  minutes is ignored, so folder resyncs don't fire.
- **Any desktop notification**: Gmail/Outlook web notifications from the
  browser, Thunderbird's new-mail banners, SMS mirrored from your phone by
  GSConnect / KDE Connect, Signal, WhatsApp desktop, ...

The same code from several sources shows one banner. Nothing leaves the
machine; no mail passwords are needed.

## What counts as a code

Rules in `otp.js` (no machine learning): a 4–8 digit number (or `123 456`,
`G-123456`, `FB-12345`), or a 5–8 character letter code (`93AMKP`, `Uv8LCu`),
close to a code word, in English, German or Chinese:

> code, verification, passcode, OTP, PIN, one-time, security code ·
> Bestätigungscode, Sicherheitscode, Verifizierungscode, Anmeldecode,
> Einmalpasswort/-code, TAN/mTAN/pushTAN, Freigabecode, Zugangscode, Kennwort ·
> 验证码, 校验码, 动态码

and **not** next to things like Gutscheincode, Rabatt, Kundennummer,
Bestellnummer, Sendungsnummer, PLZ/street addresses, IBANs, phone numbers,
dates, times, amounts, meeting dial-in PINs or calendar invitations. Letter
codes only count in mails that are plainly about a code / signing in and are
not promotions.

Checked against ~1,250 real recent e-mails: it found every login/verification
code (Amazon, Apple, Zotero, Facebook, Booking.com, itch.io, Shopify) with no
false positives. Amazon's delivery PIN ("Your one-time password is ...") is
also picked up, on purpose.

## Install

    ./install.sh        # runs unit tests, copies files, tries to enable
    # first time on Wayland: log out/in, then
    gnome-extensions enable otp-autofill@chenxi

    ./uninstall.sh

## Options

Constants at the top of `extension.js`:

- `AUTO_FILL` (default `false`): type the code immediately when a browser is
  focused, without clicking Fill in. Off because the focused field may not be
  the code box.
- `CLEAR_CLIPBOARD_S` (default 180): clear the clipboard after 3 minutes if it
  still holds the code. Note that a clipboard-history extension still records
  it.
- `MAX_AGE_S`, `DEDUPE_S`, `DEBUG` (logs to
  `journalctl --user -f -o cat /usr/bin/gnome-shell`).

## Tests

    gjs -m tests/test-otp.js     # detector unit tests
    tests/nested/run.sh          # headless nested gnome-shell end-to-end test:
                                 # fake Thunderbird profile + notify-send,
                                 # checks banner, clipboard and Fill in typing
