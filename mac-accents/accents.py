# mac-accents configuration (plain Python, edit freely).
#
# The installed, user-editable copy lives at ~/.config/mac-accents/accents.py
# After editing it, run:  ibus restart     (takes ~1 s, nothing else needed)

# Delay before the accent menu pops up while a letter is held, in ms.
# None = use GNOME's key-repeat delay
# (org.gnome.desktop.peripherals.keyboard delay, default 500), like macOS.
HOLD_DELAY_MS = None

# macOS does not auto-repeat letters while press-and-hold is on (holding "k"
# types one "k").  Set to True to let letters WITHOUT variants repeat normally
# (useful for e.g. holding j/k in vim).  Letters with variants never repeat.
REPEAT_LETTERS_WITHOUT_VARIANTS = False

# Variants shown when a key is held, in menu order (1, 2, 3, ...).
# Keys are single characters; values are space-separated variants.
# This is macOS's US-English list (Keyboard-en.plist, "Roman-Accent-*").
# Max 9 variants per key (number keys 1-9 select).
ACCENTS = {
    "a": "à á â ä æ ã å ā",
    "c": "ç ć č",
    "e": "è é ê ë ē ė ę",
    "i": "î ï í ī į ì",
    "l": "ł",
    "n": "ñ ń",
    "o": "ô ö ò ó œ ø ō õ",
    "s": "ß ś š",
    "u": "û ü ù ú ū",
    "y": "ÿ",
    "z": "ž ź ż",

    "A": "À Á Â Ä Æ Ã Å Ā",
    "C": "Ç Ć Č",
    "E": "È É Ê Ë Ē Ė Ę",
    "I": "Î Ï Í Ī Į Ì",
    "L": "Ł",
    "N": "Ñ Ń",
    "O": "Ô Ö Ò Ó Œ Ø Ō Õ",
    "S": "Ś Š",          # macOS has no capital ß here; add "ẞ" if you want it
    "U": "Û Ü Ù Ú Ū",
    "Y": "Ÿ",
    "Z": "Ž Ź Ż",
}
