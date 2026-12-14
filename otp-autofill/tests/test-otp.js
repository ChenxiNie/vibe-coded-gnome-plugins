// Unit tests for otp.js. Run with:  gjs -m tests/test-otp.js

import System from 'system';
import {findCode, parseMessage, splitMbox, decodeHeader, senderName} from '../otp.js';

let failures = 0, checks = 0;
function eq(actual, expected, msg) {
    checks++;
    if (actual !== expected) {
        failures++;
        print(`FAIL: ${msg}\n   expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

// --- should find a code -----------------------------------------------------
const POSITIVE = [
    // Amazon (the e-mail that started this)
    ['amazon.de: Sign-in attempt', `Chenxi Nie,
Someone is attempting to sign in to your account.
When: Dec 05, 2026 02:38 PM Central European Standard Time
Device: Google Chrome Linux (Desktop)
Near: North Rhine-Westphalia, Germany
If this was you, your verification code is:
867499
If you didn't request it: click here to deny.
Amazon.de is a trading name for Amazon EU Sarl ... at 38 avenue John F. Kennedy,
L-1855 Luxembourg and for the Amazon Digital Germany GmbH, Domagkstr. 28, 80807 Munich`, '867499'],
    ['amazon.de: Anmeldeversuch', `Jemand versucht, sich bei Ihrem Konto anzumelden.
Wann: 05.12.2026 14:38 Uhr
Falls Sie das waren, lautet Ihr Bestätigungscode:
412907
Teilen Sie ihn mit niemandem.`, '412907'],
    ['', 'Ihr Sicherheitscode lautet 5531. Er ist 10 Minuten gültig.', '5531'],
    ['Ihr Verifizierungscode', 'Verwenden Sie den folgenden Code, um Ihre E-Mail-Adresse zu bestätigen: 284 913', '284913'],
    ['', 'Ihre mTAN für die Überweisung über 250,00 EUR an DE89 3704 0044 0532 0130 00 lautet 739104.', '739104'],
    ['DB Navigator', 'Ihr Einmalpasswort für die Anmeldung: 60215847', '60215847'],
    ['', 'G-482913 is your Google verification code.', '482913'],
    ['', '123456 is your Instagram code. Don\'t share it.', '123456'],
    ['PayPal', 'PayPal: Ihr Code lautet: 302118. Geben Sie diesen Code nicht weiter.', '302118'],
    ['Steam Guard', 'Here is the Steam Guard code you need to login to account x: 49213', '49213'],
    ['GitHub', 'Verification code: 019 284\nThis code expires in 15 minutes. Postcode 50667 Köln.', '019284'],
    ['', '【京东】验证码 836104，5分钟内有效。', '836104'],
    ['Booking.com - 你的验证码为KFHPFK', '这是你的专属验证码，无需输入密码即可安全地登录你的Booking.com帐号。 KFHPFK 请注意，该验证码仅可使用一次。', 'KFHPFK'],
    ['Booking.com - 93AMKP is your verification code', 'You just requested a verification code. This unique code allows you to create an account without using a password. 93AMKP Please note this code can only be used once.', '93AMKP'],
    ['itch.io - Log in attempt from new device', 'Log in attempt for: someone\nCopy and paste the following code into itch.io to access your account:\n\nUv8LCu\n\nThis token will expire after using it.', 'Uv8LCu'],
    ['', 'Your verification code is 482913 (reference ABC12345).', '482913'],
    ['Microsoft account security code', 'Please use the following security code for the Microsoft account ch***@iccb.org.\nSecurity code: 4821\nIf you don\'t recognize the account, click here.', '4821'],
];
for (const [subject, body, code] of POSITIVE)
    eq(findCode(body, subject), code, `positive: ${(subject || body).slice(0, 50)}`);

// --- should NOT find a code -------------------------------------------------
const NEGATIVE = [
    ['Your order has shipped', 'Order 302-1234567-1234567. Tracking number 123456789. Arrives Dec 7, 2026.'],
    ['Rechnung', 'Ihre Rechnung über 1234 EUR ist fällig am 15.12.2026. Kundennummer 584923.'],
    ['20% Rabatt', 'Mit dem Gutscheincode 448812 sparen Sie 20%!'],
    ['Meeting', 'Let\'s meet at 14:30 in room 2041, Zülpicher Str. 47, 50674 Köln.'],
    ['', 'Call me on +49 221 123456 when you are free.'],
    ['Join the call', 'Google Meet joining info. Or dial: (DE) PIN: 877 510 586#'],
    ['Summer sale', 'Use code SUMMER20 at checkout for 20% off!'],
    ['Summer sale', 'Nutzen Sie den Code HERBST25 und sparen Sie 25 Euro.'],
    ['New sign-in', 'We noticed a new sign-in to your account. Device: Edge on Windows. If this was you, no action is needed.'],
    ['Your code is ready', 'We sent the code to your phone, PLEASE check it. URGENT'],
    ['Product news', 'The new RTX4090 needs no special code. It ships with ISO27001 certified drivers.'],
    ['Newsletter', 'Welcome to our newsletter, 2026 edition. We have 1500 new articles.'],
];
for (const [subject, body] of NEGATIVE)
    eq(findCode(body, subject), null, `negative: ${subject || body.slice(0, 50)}`);

// --- MIME / mbox ------------------------------------------------------------
const mbox = `From - Sat Dec 05 13:39:37 2026
X-Mozilla-Status: 0001
Date: Sat, 5 Dec 2026 13:38:55 +0000
From: "amazon.de" <account-update@amazon.de>
Subject: =?UTF-8?Q?amazon.de:_Anmeldeversuch_f=C3=BCr_Ihr_Konto?=
Message-ID: <abc@amazon.de>
Content-Type: multipart/alternative;
\tboundary="----=_Part_1"

------=_Part_1
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: quoted-printable

Ihr Best=C3=A4tigungscode lautet:=20
=
867499

------=_Part_1
Content-Type: text/html; charset=utf-8
Content-Transfer-Encoding: base64

PHA+SWhyIEJlc3TDpHRpZ3VuZ3Njb2RlIGxhdXRldDo8L3A+PHA+PGI+ODY3NDk5PC9iPjwvcD4=
------=_Part_1--

From - Sat Dec 05 13:40:00 2026
Date: Sat, 5 Dec 2026 13:39:55 +0000
From: Someone <a@b.de>
Subject: Hallo

Wie geht's? Treffen um 15:00?
`;
const msgs = splitMbox(mbox);
eq(msgs.length, 2, 'mbox: two messages');
const m = parseMessage(msgs[0]);
eq(m.subject, 'amazon.de: Anmeldeversuch für Ihr Konto', 'mime: RFC 2047 subject');
eq(m.date?.toISOString(), '2026-12-05T13:38:55.000Z', 'mime: date');
eq(/Bestätigungscode lautet:\s+867499/u.test(m.text), true, 'mime: qp body decoded');
eq(m.text.includes('<b>'), false, 'mime: html stripped');
eq(findCode(m.text, m.subject), '867499', 'mime: code found');
eq(senderName(m.from), 'amazon.de', 'sender name');
eq(findCode(parseMessage(msgs[1]).text, 'Hallo'), null, 'mbox: second message has no code');
eq(decodeHeader('=?utf-8?B?6aqM6K+B56CB?='), '验证码', 'mime: base64 header');

print(`${checks - failures}/${checks} checks passed`);
System.exit(failures ? 1 : 0);
