// Pure helpers for OTP Autofill: mbox splitting, minimal MIME decoding and
// one-time-code detection.
//
// No GNOME imports: runs under plain `gjs -m` for unit tests and inside
// gnome-shell.

// ---------------------------------------------------------------------------
// Code detection
// ---------------------------------------------------------------------------

// Words that, close to a number, mean "this number is a login code".
// Matched case-insensitively, without word boundaries on the left so German
// compounds work (Bestätigungscode, Sicherheitscode, Anmeldecode, ...).
const KEYWORDS = [
    // English
    'code', 'passcode', 'otp', 'one-time', 'one time', 'pin\\b', 'token',
    'verification', 'verify', 'security', '2fa', 'two-factor', 'authenticat',
    // German
    'bestätig', 'bestaetig', 'verifizierung', 'sicherheits', 'einmal',
    'kennwort', 'passwort', '\\btan\\b', 'mtan', 'pushtan', 'freigabe',
    'zugangs', 'anmelde', 'prüf', 'authentifizierung', 'authentisierung',
    // Other languages that show up a lot
    '验证码', '校验码', '动态码', '确认码', 'código', 'codice', 'kod\\b',
    'コード', '인증',
];
const KEYWORD_RE = new RegExp(`(${KEYWORDS.join('|')})`, 'giu');

// Words right before a keyword that make it *not* a login code.
const NEGATIVE_RE = new RegExp([
    // English
    'meeting', 'webinar', 'booking (code|ref|number|id)', 'reservation', 'flight', 'boarding', 'pnr', 'sort', 'routing', 'iban', 'swift', 'phone', 'tel', 'fax', 'zoom', 'webex', 'dial', 'promo', 'discount', 'voucher', 'coupon', 'gift', 'zip', 'post', 'bar',
    'qr', 'order', 'tracking', 'reference', 'referral', 'invite', 'invitation',
    'customer', 'account number', 'country', 'area', 'source', 'error', 'status',
    // German
    'gutschein', 'rabatt', 'aktions', 'geschenk', 'postleitzahl', 'plz',
    'bestell', 'sendungs', 'kunden', 'rechnungs', 'vertrags', 'auftrags',
    'mitglieds', 'referenz', 'buchungs', 'reservierungs', 'flug', 'ticket', 'nummer', 'telefon', 'handy', 'konferenz', 'besprechung', 'einwahl', 'fehler', 'bank', 'bankleit', 'steuer',
].join('|'), 'iu');

// How far (in characters) a keyword may be before / after a candidate.
const BEFORE_WINDOW = 60;
const AFTER_WINDOW = 30;
// 4-digit codes are easier to confuse with model numbers etc.: need the
// keyword closer.
const SHORT_CODE_WINDOW = 30;

// "Hauptstraße 2, 42929 Wermelskirchen": postal code after a street.
const STREET_RE = /(stra(ß|ss)e|str\.|weg|platz|allee|gasse|ring|damm|street|st\.|avenue|road)\s*\d+\s*[a-z]?\s*,?\s*(D-)?\s*$/iu;
// A sentence ending between keyword and number ("...without code. ISO 27001").
const SENTENCE_BREAK_RE = /[.!?]\s+[A-ZÄÖÜ]/u;

// Right after a candidate: it's a promotion, not a login code.
const PROMO_AFTER_RE = /^.{0,40}?(discount|rabatt|% off|\d+ ?%|gutschein|coupon|voucher|sparen|save|korting)/iu;

// Alphanumeric codes (Booking.com "KFHPFK", itch.io "Uv8LCu") must be this
// close to a keyword, and are never these words.
const ALNUM_WINDOW = 45;
const ALNUM_LETTERS_WINDOW = 12;
// ...and only in messages that are plainly about a code / signing in.
const STRONG_RE = /verif|code|验证码|sign.?in|log.?in|anmeld|bestätig|one.time|einmal|2fa|passcode|\botp\b|access your account/iu;
const PROMO_RE = /%|\boff\b|sale|rabatt|angebot|deal|gutschein|coupon|newsletter|black friday/iu;
const ALNUM_STOP = new Set(['CODE', 'CODES', 'EMAIL', 'E-MAIL', 'HTTPS', 'LOGIN', 'SIGNIN',
    'VERIFY', 'TOKEN', 'PASSWORD', 'ACCOUNT', 'AMAZON', 'GOOGLE', 'APPLE', 'PAYPAL',
    'HELLO', 'DEVICE', 'SECURITY', 'IMPORTANT', 'NOTICE', 'WARNING', 'BITTE', 'HINWEIS',
    'ACHTUNG', 'KONTO', 'GERMANY', 'DEUTSCHLAND', 'EUROPE', 'LINUX', 'WINDOWS', 'CHROME']);

const MONTHS_RE = /(jan|feb|mar|mär|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez)[a-zä]*\.?\s*$/iu;

/**
 * Collapse whitespace and drop things that look like numbers but never are
 * codes (URLs, e-mail addresses, phone numbers, IBANs).
 *
 * @param {string} text
 * @returns {string}
 */
function normalize(text) {
    return text
        .replace(/https?:\/\/\S+/giu, ' ')
        .replace(/\S+@\S+\.\S+/gu, ' ')
        .replace(/\+\d[\d ()/-]{6,}\d/gu, ' ')
        .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}\b/gu, ' ')
        // "G-123456" (Google) / "FB-12345" -> just the digits
        .replace(/\b[A-Z]{1,3}-(\d{4,8})\b/gu, ' $1')
        .replace(/[\s\u00a0\u200b]+/gu, ' ');
}

/**
 * Find the one-time code in a message, or null.
 *
 * @param {string} body - plain text of the message / notification
 * @param {string} [subject] - e-mail subject or notification title
 * @returns {string|null} the code: digits only (spaces/dashes removed), or
 *   a letter code as written
 */
export function findCode(body, subject = '') {
    return findCodeDetailed(body, subject)?.code ?? null;
}

/**
 * Like findCode, but also returns where it was found (for debugging).
 *
 * @returns {{code: string, context: string}|null}
 */
export function findCodeDetailed(body, subject = '') {
    // Calendar invitations carry meeting passcodes, never login codes.
    if (/^(updated |new )?(invitation|einladung|aktualisierte einladung)\b|^(accepted|declined|angenommen|abgelehnt):/iu.test((subject ?? '').trim()))
        return null;
    const text = normalize(`${subject ?? ''} \n ${body ?? ''}`);

    const keywords = [];
    for (const m of text.matchAll(KEYWORD_RE)) {
        const lead = text.slice(Math.max(0, m.index - 40), m.index + m[0].length);
        if (NEGATIVE_RE.test(lead))
            continue;
        keywords.push({start: m.index, end: m.index + m[0].length});
    }
    if (keywords.length === 0)
        return null;

    // Distance (in characters, after-keyword weighted) from the candidate to
    // the closest usable keyword, or Infinity.
    const keywordDistance = (start, end, before, after) => {
        let dist = Infinity;
        for (const k of keywords) {
            if (k.end <= start && start - k.end <= before &&
                !SENTENCE_BREAK_RE.test(text.slice(k.end, start)))
                dist = Math.min(dist, start - k.end);
            else if (k.start >= end && k.start - end <= after &&
                     !SENTENCE_BREAK_RE.test(text.slice(end, k.start)))
                dist = Math.min(dist, (k.start - end) * 1.5);
        }
        return dist;
    };
    const rejected = (start, end) =>
        STREET_RE.test(text.slice(Math.max(0, start - 40), start)) ||
        // "Kundennummer: 8435161", "Sort Code: 1456 172"
        NEGATIVE_RE.test(text.slice(Math.max(0, start - 20), start)) ||
        PROMO_AFTER_RE.test(text.slice(end, end + 60));

    let best = null;
    const consider = (code, score, start, end) => {
        if (!best || score < best.score)
            best = {code, score, context: text.slice(Math.max(0, start - 80), end + 30)};
    };

    // 4-8 digits, or 3+3 split ("123 456" / "123-456"); not part of a longer
    // number, decimal, date, time, amount, percentage or PIN ("877 510 586#").
    const DIGITS_RE = /(?<![\w.,:/#€$£%+-])(\d{3}[ -]\d{3}|\d{4,8})(?![\w%€$£#]|[.,:/-]\d|[ -]\d)/gu;
    for (const m of text.matchAll(DIGITS_RE)) {
        const raw = m[1];
        const digits = raw.replace(/\D/gu, '');
        const start = m.index;
        const end = start + raw.length;

        // Years ("Dec 05, 2026"), and numbers right after a month name.
        if (digits.length === 4 && /^(19|20)\d\d$/u.test(digits))
            continue;
        if (MONTHS_RE.test(text.slice(Math.max(0, start - 12), start)))
            continue;
        // Amounts: "EUR 1234", "1234 EUR"
        if (/(eur|usd|chf|€|\$)\s*$/iu.test(text.slice(Math.max(0, start - 5), start)) ||
            /^\s*(eur|usd|chf|€|\$)/iu.test(text.slice(end, end + 5)))
            continue;
        if (rejected(start, end))
            continue;

        const dist = keywordDistance(start, end,
            digits.length === 4 ? SHORT_CODE_WINDOW : BEFORE_WINDOW, AFTER_WINDOW);
        if (dist === Infinity)
            continue;

        let score = dist;
        if (digits.length === 6)
            score -= 15;
        else if (digits.length === 4 || digits.length === 8)
            score += 10;
        consider(digits, score, start, end);
    }

    const gate = `${subject ?? ''} ${(body ?? '').length < 400 ? body : ''}`;
    const lettersAllowed = STRONG_RE.test(gate) && !PROMO_RE.test(gate);

    // Letter codes: 5-8 characters, either letters+digits mixed ("93AMKP",
    // "Uv8LCu") or all capitals ("KFHPFK"). Only close to a keyword, and
    // always ranked behind a digit code.
    const ALNUM_RE = /(?<![\w.,:/#@&=?-])([A-Za-z0-9]{5,8})(?![\w@/-]|[.,:]\w)/gu;
    for (const m of lettersAllowed ? text.matchAll(ALNUM_RE) : []) {
        const tok = m[1];
        // Brand names repeat ("ORCID"); a code shows up once or twice.
        // (subject + plain part + HTML part can hold the code 3-4 times)
        if (text.split(tok).length - 1 >= 5)
            continue;
        const hasDigit = /\d/u.test(tok), hasLetter = /[A-Za-z]/u.test(tok);
        if (!hasLetter)
            continue; // digit-only: handled above
        if (!(hasDigit && /[A-Z]/u.test(tok)) && !/^[A-Z]+$/u.test(tok))
            continue;
        if (ALNUM_STOP.has(tok.toUpperCase()) || KEYWORD_RE.test(tok)) {
            KEYWORD_RE.lastIndex = 0;
            continue;
        }
        KEYWORD_RE.lastIndex = 0;
        // Model / product numbers like "V8", "RTX4090", "ISO27001"
        if (/^[A-Z]{1,4}\d+$/u.test(tok) && !/^\d/u.test(tok) && tok.replace(/\D/gu, '').length >= 3)
            continue;
        const start = m.index, end = start + tok.length;
        if (rejected(start, end))
            continue;
        // All capitals and no digit ("KFHPFK") looks like shouting ("PLEASE",
        // "URGENT") unless it sits right next to the keyword.
        const window = hasDigit ? ALNUM_WINDOW : ALNUM_LETTERS_WINDOW;
        const dist = keywordDistance(start, end, window, Math.min(window, AFTER_WINDOW));
        if (dist === Infinity)
            continue;
        consider(tok, dist + 40, start, end);
    }

    return best;
}

// ---------------------------------------------------------------------------
// MIME
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToBytes(s) {
    s = s.replace(/[^A-Za-z0-9+/]/gu, '');
    const out = new Uint8Array(Math.floor(s.length * 3 / 4));
    let n = 0, bits = 0, buf = 0;
    for (const c of s) {
        buf = (buf << 6) | B64.indexOf(c);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[n++] = (buf >> bits) & 0xff;
        }
    }
    return out.subarray(0, n);
}

function qpToBytes(s, header = false) {
    if (header)
        s = s.replace(/_/gu, ' ');
    s = s.replace(/=\r?\n/gu, '');
    const out = [];
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c === '=' && /^[0-9A-Fa-f]{2}$/u.test(s.substr(i + 1, 2))) {
            out.push(parseInt(s.substr(i + 1, 2), 16));
            i += 2;
        } else {
            // The source string was decoded as UTF-8; re-encode non-ASCII.
            for (const b of new TextEncoder().encode(c))
                out.push(b);
        }
    }
    return new Uint8Array(out);
}

function decodeBytes(bytes, charset = 'utf-8') {
    try {
        return new TextDecoder(charset || 'utf-8').decode(bytes);
    } catch {
        return new TextDecoder('utf-8').decode(bytes);
    }
}

/** RFC 2047 encoded-words in headers. */
export function decodeHeader(value) {
    return (value ?? '')
        .replace(/\?=\s+=\?/gu, '?==?')
        .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/gu, (_, cs, enc, data) => {
            const bytes = enc.toUpperCase() === 'B'
                ? base64ToBytes(data) : qpToBytes(data, true);
            return decodeBytes(bytes, cs);
        });
}

function splitHeaders(raw) {
    const m = /\r?\n\r?\n/u.exec(raw);
    const head = m ? raw.slice(0, m.index) : raw;
    const body = m ? raw.slice(m.index + m[0].length) : '';
    const headers = {};
    for (const line of head.replace(/\r?\n[ \t]+/gu, ' ').split(/\r?\n/u)) {
        const i = line.indexOf(':');
        if (i > 0) {
            const k = line.slice(0, i).trim().toLowerCase();
            if (!(k in headers))
                headers[k] = line.slice(i + 1).trim();
        }
    }
    return {headers, body};
}

function param(value, name) {
    const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, 'iu').exec(value ?? '');
    return m ? (m[2] ?? m[1]) : null;
}

export function htmlToText(html) {
    return html
        .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/giu, ' ')
        .replace(/<br\s*\/?>|<\/(p|div|tr|td|h\d|li)>/giu, '\n')
        .replace(/<[^>]+>/gu, ' ')
        .replace(/&nbsp;/giu, ' ')
        .replace(/&amp;/giu, '&')
        .replace(/&lt;/giu, '<')
        .replace(/&gt;/giu, '>')
        .replace(/&quot;/giu, '"')
        .replace(/&#(\d+);/gu, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/giu, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

/** Returns {plain, html} text of a MIME entity (recursing into multiparts). */
function entityText(headers, body, depth = 0) {
    const ctype = (headers['content-type'] ?? 'text/plain').toLowerCase();
    if (ctype.startsWith('multipart/') && depth < 8) {
        const boundary = param(headers['content-type'], 'boundary');
        if (!boundary)
            return {plain: '', html: ''};
        const out = {plain: '', html: ''};
        const parts = body.split(`--${boundary}`).slice(1);
        for (const part of parts) {
            if (part.startsWith('--'))
                break;
            const p = splitHeaders(part.replace(/^\r?\n/u, ''));
            const t = entityText(p.headers, p.body, depth + 1);
            out.plain ||= t.plain;
            out.html ||= t.html;
        }
        return out;
    }
    if (!ctype.startsWith('text/'))
        return {plain: '', html: ''};

    const enc = (headers['content-transfer-encoding'] ?? '').toLowerCase();
    const charset = param(headers['content-type'], 'charset') ?? 'utf-8';
    let text;
    if (enc === 'base64')
        text = decodeBytes(base64ToBytes(body), charset);
    else if (enc === 'quoted-printable')
        text = decodeBytes(qpToBytes(body), charset);
    else
        text = body;

    return ctype.startsWith('text/html')
        ? {plain: '', html: text} : {plain: text, html: ''};
}

/**
 * @param {string} raw - one RFC 822 message
 * @returns {{subject: string, from: string, date: Date|null,
 *            messageId: string, text: string}}
 */
export function parseMessage(raw) {
    const {headers, body} = splitHeaders(raw);
    const {plain, html} = entityText(headers, body);
    const date = headers['date'] ? new Date(headers['date']) : null;
    return {
        subject: decodeHeader(headers['subject']),
        from: decodeHeader(headers['from']),
        date: date && !isNaN(date) ? date : null,
        messageId: headers['message-id'] ?? '',
        // HTML usually has the code in a cleaner layout than the plain part;
        // try both.
        text: [plain, html ? htmlToText(html) : ''].filter(Boolean).join('\n'),
    };
}

/**
 * Split newly appended mbox data into messages. The chunk is assumed to start
 * at a message boundary (we always read from the previous end of file).
 *
 * @param {string} chunk
 * @returns {string[]}
 */
export function splitMbox(chunk) {
    return chunk.split(/^From .*\r?\n/mu)
        .map(s => s.trim())
        .filter(s => /^[\w-]+:/u.test(s));
}

/** Short name of the sender for the banner: "Amazon.de" from the From header. */
export function senderName(from) {
    const m = /^\s*"?([^"<]+?)"?\s*</u.exec(from ?? '');
    if (m)
        return m[1].trim();
    const d = /@([\w.-]+)/u.exec(from ?? '');
    return d ? d[1] : (from ?? '').trim();
}
