/* Thunderbird for GNOME: privileged part.
 *
 * - X (close) and – (minimize) on a main Thunderbird window hide it instead
 *   (the GTK window is unmapped, Thunderbird keeps running: mail is fetched,
 *   notifications still pop up). Quit (Ctrl+Q, menu) still quits.
 * - A Unix socket at $XDG_RUNTIME_DIR/thunderbird-gnome.sock talks to the GNOME
 *   Shell extension that draws the top-bar icon:
 *     Thunderbird -> shell:  "state <hidden 0|1> <unread inbox count>"
 *     shell -> Thunderbird:  "show" | "hide" | "quit"
 *   (For the snap, $XDG_RUNTIME_DIR is /run/user/<uid>/snap.thunderbird.)
 * - If the top-bar extension isn't connected, X minimizes instead of hiding,
 *   so Thunderbird can never get lost.
 * - Starting Thunderbird again (dash, app grid) while it is hidden shows it.
 * - Calendar: the shell asks for the events in a date range and gets them
 *   from Thunderbird's own calendar engine (so repeating events, time zones,
 *   all-day events and every enabled calendar work as in Thunderbird):
 *     shell -> Thunderbird:  "events <request id> <begin ms> <end ms>"
 *     Thunderbird -> shell:  "events <request id> <JSON array>"
 *     Thunderbird -> shell:  "calendar-changed"   (re-request)
 *     shell -> Thunderbird:  "calendar <YYYY-MM-DD>" (open calendar tab there)
 */

"use strict";

var { ExtensionCommon } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionCommon.sys.mjs"
);
var { ExtensionSupport } = ChromeUtils.importESModule(
  "resource:///modules/ExtensionSupport.sys.mjs"
);
var { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
var { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);
var { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);
// Not a default global in experiment scripts.
Cu.importGlobalProperties(["TextEncoder"]);
var { cal } = ChromeUtils.importESModule(
  "resource:///modules/calendar/calUtils.sys.mjs"
);

const ADDON_ID = "thunderbird-gnome@chenxi";
const MAIN_WINDOW_URL = "chrome://messenger/content/messenger.xhtml";
const SOCKET_NAME = "thunderbird-gnome.sock";
const CMDLINE_CONTRACT = "@chenxi/thunderbird-gnome/clh;1";
const CMDLINE_CID = Components.ID("{6f1d3a52-6a2e-4d0b-9a57-2f5c3c1e8b41}");
const CMDLINE_CATEGORY_ENTRY = "a-thunderbird-gnome";

function log(msg) {
  if (Services.prefs.getBoolPref("extensions.thunderbird-gnome.debug", false)) {
    console.log(`thunderbird-gnome: ${new Date().toISOString().slice(11, 23)} ${msg}`);
  }
}

function baseWindow(win) {
  return win.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow);
}

/** One connected top-bar extension. */
class Client {
  constructor(tray, transport) {
    this.tray = tray;
    this.transport = transport;
    this.buffer = "";
    this.out = transport.openOutputStream(Ci.nsITransport.OPEN_UNBUFFERED, 0, 0);
    const input = transport.openInputStream(0, 0, 0);
    this.pump = Cc["@mozilla.org/network/input-stream-pump;1"].createInstance(
      Ci.nsIInputStreamPump
    );
    this.pump.init(input, 0, 0, false);
    this.pump.asyncRead(this);
  }

  onStartRequest() {}

  onDataAvailable(request, stream, offset, count) {
    // Raw bytes (commands are ASCII). A charset converter here would wrap
    // and end the socket stream after the first read.
    this.buffer += NetUtil.readInputStreamToString(stream, count);
    let i;
    while ((i = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, i).trim();
      this.buffer = this.buffer.slice(i + 1);
      if (line) {
        // Not from inside the pump callback: showing a window can spin the
        // event loop, which makes the pump end the stream early.
        Services.tm.dispatchToMainThread(() => this.tray.command(line, this));
      }
    }
  }

  onStopRequest(request, status) {
    log(`client stream ended (${status})`);
    this.close();
  }

  send(line) {
    try {
      // nsIOutputStream.write() takes a "binary string" (one char per byte):
      // encode as UTF-8 first, or every non-Latin-1 character (umlauts are
      // fine by luck, 验证 or emoji aren't) turns into garbage bytes.
      const bytes = new TextEncoder().encode(`${line}\n`);
      let data = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        data += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      this.out.write(data, data.length);
      log(`sent ${line.slice(0, 120)} (${bytes.length} bytes)`);
    } catch (e) {
      log(`send failed: ${e}`);
      this.close();
    }
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.tray.clients.delete(this);
    try {
      this.out.close();
    } catch (e) {}
    try {
      this.transport.close(Cr.NS_OK);
    } catch (e) {}
    log("client disconnected");
  }
}

Client.prototype.QueryInterface = ChromeUtils.generateQI([
  "nsIStreamListener",
  "nsIRequestObserver",
]);

class Tray {
  constructor() {
    this.windows = new Map(); // window -> {onClose, onSizeMode}
    this.hidden = new Set();
    this.clients = new Set();
    this.quitting = false;
    this.unread = 0;
    this.indexing = new Set();
  }

  start() {
    ExtensionSupport.registerWindowListener(ADDON_ID, {
      chromeURLs: [MAIN_WINDOW_URL],
      onLoadWindow: win => this.hook(win),
      onUnloadWindow: win => this.unhook(win),
    });
    Services.obs.addObserver(this, "quit-application-requested");
    Services.obs.addObserver(this, "quit-application-granted");
    this.startSocket();
    this.startUnread();
    this.startCommandLine();
    this.startCalendar();
  }

  stop() {
    ExtensionSupport.unregisterWindowListener(ADDON_ID);
    for (const win of [...this.windows.keys()]) {
      this.unhook(win);
    }
    this.showAll();
    Services.obs.removeObserver(this, "quit-application-requested");
    Services.obs.removeObserver(this, "quit-application-granted");
    this.stopSocket();
    this.stopUnread();
    this.stopCommandLine();
    this.stopCalendar();
  }

  // --- windows ----------------------------------------------------------------

  hook(win) {
    if (this.windows.has(win)) {
      return;
    }
    // X in Thunderbird's own title bar calls window.close() -> DOMWindowClose;
    // the window manager's close (Alt+F4, overview) sends "close".
    const onClose = event => {
      if (this.quitting) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (this.clients.size) {
        this.hide(win);
      } else {
        win.minimize();
      }
    };
    const onSizeMode = () => {
      if (
        !this.quitting &&
        this.clients.size &&
        win.windowState == win.STATE_MINIMIZED &&
        !this.hidden.has(win)
      ) {
        // Let GTK finish the minimize first.
        setTimeout(() => this.hide(win), 50);
      }
    };
    win.addEventListener("close", onClose, true);
    win.addEventListener("DOMWindowClose", onClose, true);
    win.addEventListener("sizemodechange", onSizeMode);
    // Clicking a new-mail notification (or anything else in Thunderbird
    // that brings the main window up) calls window.focus(): show it first.
    // (focus is the window's *own* property, not inherited: keep the original
    // and assign it back on unload; never delete it.)
    const originalFocus = win.focus;
    try {
      win.focus = (...args) => {
        if (this.hidden.has(win)) {
          this.showAll();
        }
        // Version 1.1 deleted window.focus when it was unloaded; until
        // Thunderbird restarts there may be no original to call. The shell
        // brings the window to the front anyway.
        return typeof originalFocus == "function"
          ? originalFocus.apply(win, args)
          : undefined;
      };
    } catch (e) {
      log(`can't wrap focus: ${e}`);
    }
    this.windows.set(win, { onClose, onSizeMode, originalFocus });
    log("hooked a main window");
  }

  unhook(win) {
    const h = this.windows.get(win);
    if (!h) {
      return;
    }
    win.removeEventListener("close", h.onClose, true);
    win.removeEventListener("DOMWindowClose", h.onClose, true);
    win.removeEventListener("sizemodechange", h.onSizeMode);
    if (typeof h.originalFocus == "function") {
      try {
        win.focus = h.originalFocus;
      } catch (e) {}
    }
    this.windows.delete(win);
    this.hidden.delete(win);
    this.broadcast();
  }

  hide(win) {
    if (this.hidden.has(win) || win.closed) {
      return;
    }
    baseWindow(win).visibility = false;
    this.hidden.add(win);
    log("hidden");
    this.broadcast();
  }

  hideAll() {
    for (const win of this.windows.keys()) {
      this.hide(win);
    }
  }

  showAll() {
    for (const win of [...this.hidden]) {
      this.hidden.delete(win);
      if (win.closed) {
        continue;
      }
      baseWindow(win).visibility = true;
      if (win.windowState == win.STATE_MINIMIZED) {
        win.restore();
      }
      win.focus();
    }
    log("shown");
    this.broadcast();
  }

  get allHidden() {
    return this.windows.size > 0 && this.hidden.size >= this.windows.size;
  }

  // --- quit -------------------------------------------------------------------

  observe(subject, topic) {
    if (topic == "quit-application-requested") {
      // Let the windows close. If something cancels the quit, go back.
      this.quitting = true;
      clearTimeout(this.quitReset);
      this.quitReset = setTimeout(() => {
        this.quitting = false;
      }, 5000);
    } else if (topic == "quit-application-granted") {
      clearTimeout(this.quitReset);
      this.quitting = true;
      this.showAll();
      this.stopSocket();
    }
  }

  quit() {
    this.quitting = true;
    const cancel = Cc["@mozilla.org/supports-PRBool;1"].createInstance(
      Ci.nsISupportsPRBool
    );
    Services.obs.notifyObservers(cancel, "quit-application-requested");
    if (cancel.data) {
      this.quitting = false;
      this.showAll();
      return;
    }
    Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
  }

  // --- socket -----------------------------------------------------------------

  get socketPath() {
    // Override for tests: THUNDERBIRD_GNOME_SOCKET=/path/to.sock
    if (Services.env.get("THUNDERBIRD_GNOME_SOCKET")) {
      return Services.env.get("THUNDERBIRD_GNOME_SOCKET");
    }
    const dir = Services.env.get("XDG_RUNTIME_DIR") || PathUtils.tempDir;
    return PathUtils.join(dir, SOCKET_NAME);
  }

  startSocket() {
    const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(this.socketPath);
    if (file.exists()) {
      file.remove(false); // stale socket from a previous run
    }
    this.server = Cc["@mozilla.org/network/server-socket;1"].createInstance(
      Ci.nsIServerSocket
    );
    this.server.initWithFilename(file, 0o600, -1);
    this.server.asyncListen(this);
    log(`listening on ${this.socketPath}`);
  }

  stopSocket() {
    for (const client of [...this.clients]) {
      client.close();
    }
    if (this.server) {
      this.server.close();
      this.server = null;
      try {
        const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
        file.initWithPath(this.socketPath);
        file.remove(false);
      } catch (e) {}
    }
  }

  onSocketAccepted(server, transport) {
    const client = new Client(this, transport);
    this.clients.add(client);
    log("client connected");
    client.send(this.stateLine());
  }

  onStopListening() {}

  stateLine() {
    return `state ${this.allHidden ? 1 : 0} ${this.unread}`;
  }

  broadcast() {
    const line = this.stateLine();
    if (line == this.lastState) {
      return;
    }
    this.lastState = line;
    for (const client of [...this.clients]) {
      client.send(line);
    }
  }

  command(line, client) {
    log(`command ${line}`);
    const [verb, ...args] = line.split(" ");
    switch (verb) {
      case "show":
        this.showAll();
        break;
      case "hide":
        this.hideAll();
        break;
      case "quit":
        this.quit();
        break;
      case "state":
        this.lastState = null;
        this.broadcast();
        break;
      case "events":
        this.sendEvents(client, args[0], Number(args[1]), Number(args[2]));
        break;
      case "calendar":
        this.openCalendar(args[0]);
        break;
      case "restart-calendar":
        // Tests only: re-run calendar startup as if the add-on had just been
        // installed into a running Thunderbird.
        if (Services.prefs.getBoolPref("extensions.thunderbird-gnome.debug", false)) {
          this.stopCalendar();
          this.startCalendar();
        }
        break;
      case "status":
        client.send(`status ${JSON.stringify(this.status())}`);
        break;
    }
  }

  // --- unread count -----------------------------------------------------------

  countUnread() {
    let n = 0;
    for (const server of MailServices.accounts.allServers) {
      if (server.type == "rss" || server.type == "nntp") {
        continue;
      }
      try {
        const inbox = server.rootFolder.getFolderWithFlags(
          Ci.nsMsgFolderFlags.Inbox
        );
        if (inbox) {
          // Local / POP3 inboxes that were never opened this session may not
          // be indexed yet (they then read 0): open them once; the
          // unread-count listener picks up the result. IMAP inboxes are
          // kept current by Thunderbird's own sync.
          if (
            (server.type == "none" || server.type == "pop3") &&
            !this.indexing.has(inbox.URI)
          ) {
            this.indexing.add(inbox.URI);
            inbox.updateFolder(null);
          }
          n += Math.max(0, inbox.getNumUnread(false));
        }
      } catch (e) {}
    }
    return n;
  }

  updateUnread() {
    this.unreadTimer = null;
    this.unread = this.countUnread();
    this.broadcast();
  }

  startUnread() {
    this.folderListener = {
      onFolderIntPropertyChanged: (folder, property) => {
        if (property == "TotalUnreadMessages" && !this.unreadTimer) {
          this.unreadTimer = setTimeout(() => this.updateUnread(), 500);
        }
      },
      QueryInterface: ChromeUtils.generateQI(["nsIFolderListener"]),
    };
    MailServices.mailSession.AddFolderListener(
      this.folderListener,
      Ci.nsIFolderListener.intPropertyChanged
    );
    this.updateUnread();
  }

  stopUnread() {
    clearTimeout(this.unreadTimer);
    MailServices.mailSession.RemoveFolderListener(this.folderListener);
  }

  // --- calendar ---------------------------------------------------------------

  startCalendar() {
    // Touching the calendar manager before Thunderbird's first main window
    // has loaded its calendar component breaks Thunderbird's startup order:
    // wait for that window's delayed startup.
    // (The flag lives on gMailInit; when the add-on is installed or updated
    // in a running Thunderbird the notification below has long been sent.)
    const ready = () =>
      [...Services.wm.getEnumerator("mail:3pane")].some(
        w => w.gMailInit?.delayedStartupFinished
      );
    if (ready()) {
      this.initCalendar();
    } else {
      // Safety net in case the notification is missed: poll the flag.
      const poll = (tries = 0) => {
        this.calendarPoll = setTimeout(() => {
          if (this.calendarReady) {
            return;
          }
          if (ready() || tries > 60) {
            this.initCalendar();
          } else {
            poll(tries + 1);
          }
        }, 1000);
      };
      poll();
      this.calendarStartupObserver = {
        observe: () => this.initCalendar(),
      };
      Services.obs.addObserver(
        this.calendarStartupObserver,
        "browser-delayed-startup-finished"
      );
    }
  }

  initCalendar() {
    if (this.calendarReady) {
      return;
    }
    clearTimeout(this.calendarPoll);
    if (this.calendarStartupObserver) {
      Services.obs.removeObserver(
        this.calendarStartupObserver,
        "browser-delayed-startup-finished"
      );
      this.calendarStartupObserver = null;
    }
    const changed = () => this.calendarChanged();
    this.calObserver = {
      onStartBatch() {},
      onEndBatch: changed,
      onLoad: changed,
      onAddItem: changed,
      onModifyItem: changed,
      onDeleteItem: changed,
      onError() {},
      onPropertyChanged: (calendar, name) => {
        if (["disabled", "calendar-main-in-composite"].includes(name)) {
          changed();
        }
      },
      onPropertyDeleting() {},
      QueryInterface: ChromeUtils.generateQI(["calIObserver"]),
    };
    this.calManagerObserver = {
      onCalendarRegistered: changed,
      onCalendarUnregistering: changed,
      onCalendarDeleting: changed,
      onCalendarOrderChanged() {},
      QueryInterface: ChromeUtils.generateQI(["calICalendarManagerObserver"]),
    };
    cal.manager.addCalendarObserver(this.calObserver);
    cal.manager.addObserver(this.calManagerObserver);
    this.calendarReady = true;
    log("calendar ready");
    changed(); // anyone who asked before now gets told to ask again
  }

  stopCalendar() {
    clearTimeout(this.calendarTimer);
    clearTimeout(this.calendarPoll);
    if (this.calendarStartupObserver) {
      Services.obs.removeObserver(
        this.calendarStartupObserver,
        "browser-delayed-startup-finished"
      );
    }
    if (this.calendarReady) {
      cal.manager.removeCalendarObserver(this.calObserver);
      cal.manager.removeObserver(this.calManagerObserver);
      this.calendarReady = false;
    }
  }

  calendarChanged() {
    // CalDAV syncs arrive as bursts of item changes: tell the shell once.
    if (this.calendarTimer) {
      return;
    }
    this.calendarTimer = setTimeout(() => {
      this.calendarTimer = null;
      for (const client of [...this.clients]) {
        client.send("calendar-changed");
      }
    }, 1000);
  }

  /** For debugging: what the add-on sees. */
  status() {
    return {
      version: "1.3",
      calendarReady: !!this.calendarReady,
      windows: this.windows.size,
      hidden: this.hidden.size,
      unread: this.unread,
      calendars: this.calendarReady
        ? cal.manager.getCalendars().map(c => ({
            name: c.name,
            type: c.type,
            disabled: !!c.getProperty("disabled"),
            shown: c.getProperty("calendar-main-in-composite") !== false,
          }))
        : null,
    };
  }

  /** The calendars Thunderbird itself shows (enabled and ticked). */
  shownCalendars() {
    return cal.manager
      .getCalendars()
      .filter(
        c =>
          !c.getProperty("disabled") &&
          c.getProperty("calendar-main-in-composite") !== false
      );
  }

  async sendEvents(client, id, begin, end) {
    const events = [];
    if (!this.calendarReady) {
      client.send(`events ${id} []`); // "calendar-changed" follows when ready
      return;
    }
    try {
      const tz = cal.dtz.defaultTimezone;
      const start = cal.dtz.jsDateToDateTime(new Date(begin), tz);
      const stop = cal.dtz.jsDateToDateTime(new Date(end), tz);
      const filter =
        Ci.calICalendar.ITEM_FILTER_TYPE_EVENT |
        Ci.calICalendar.ITEM_FILTER_CLASS_OCCURRENCES;
      const lists = await Promise.all(
        this.shownCalendars().map(c =>
          c.getItemsAsArray(filter, 0, start, stop).catch(e => {
            log(`calendar ${c.name}: ${e}`);
            return [];
          })
        )
      );
      for (const item of lists.flat()) {
        const event = this.eventJSON(item, tz);
        if (event) {
          events.push(event);
        }
      }
    } catch (e) {
      log(`events failed: ${e}`);
    }
    log(`events ${id}: ${events.length}`);
    client.send(`events ${id} ${JSON.stringify(events)}`);
  }

  /**
   * Timed events: epoch ms. All-day events: local "YYYY-MM-DD" days (end
   * exclusive), so the shell places them on the right days in its own zone.
   */
  eventJSON(item, tz) {
    const s = item.startDate;
    const e = item.endDate || item.startDate;
    if (!s) {
      return null;
    }
    const day = dt =>
      `${dt.year}-${String(dt.month + 1).padStart(2, "0")}-${String(dt.day).padStart(2, "0")}`;
    const allDay = s.isDate;
    // Floating times (no time zone) mean "local time", as Thunderbird
    // shows them; nativeTime alone would read them as UTC.
    const ms = dt => {
      if (dt.timezone?.isFloating) {
        dt = dt.clone();
        dt.timezone = tz;
      }
      return dt.nativeTime / 1000;
    };
    return {
      id: `${item.calendar?.id}/${item.hashId || item.id}`,
      summary: item.title || "",
      allDay,
      start: allDay ? day(s) : ms(s),
      end: allDay ? day(e) : ms(e),
      calendar: item.calendar?.name ?? "",
    };
  }

  openCalendar(date) {
    this.showAll();
    const win = Services.wm.getMostRecentWindow("mail:3pane");
    if (!win) {
      return;
    }
    win.focus();
    const go = () => {
      try {
        if (/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) {
          win.goToDate(cal.createDateTime(date.replaceAll("-", "")));
        }
      } catch (e) {
        log(`goToDate: ${e}`);
      }
    };
    const tabmail = win.document.getElementById("tabmail");
    const open = tabmail.tabInfo.find(t => t.mode.name == "calendar");
    if (open) {
      tabmail.switchToTab(open);
      go();
    } else {
      tabmail.openTab("calendar", { onLoad: go });
      setTimeout(go, 1000); // in case onLoad isn't called for this tab type
    }
  }

  // --- starting Thunderbird again shows the hidden window ----------------------

  startCommandLine() {
    const handler = {
      handle: () => {
        if (this.hidden.size) {
          log("started again: showing");
          this.showAll();
        }
      },
      helpInfo: "",
      QueryInterface: ChromeUtils.generateQI(["nsICommandLineHandler"]),
    };
    this.cmdlineFactory = {
      createInstance: iid => handler.QueryInterface(iid),
      QueryInterface: ChromeUtils.generateQI(["nsIFactory"]),
    };
    Components.manager
      .QueryInterface(Ci.nsIComponentRegistrar)
      .registerFactory(
        CMDLINE_CID,
        "Thunderbird for GNOME command line handler",
        CMDLINE_CONTRACT,
        this.cmdlineFactory
      );
    Services.catMan.addCategoryEntry(
      "command-line-handler",
      CMDLINE_CATEGORY_ENTRY,
      CMDLINE_CONTRACT,
      false,
      true
    );
  }

  stopCommandLine() {
    Services.catMan.deleteCategoryEntry(
      "command-line-handler",
      CMDLINE_CATEGORY_ENTRY,
      false
    );
    Components.manager
      .QueryInterface(Ci.nsIComponentRegistrar)
      .unregisterFactory(CMDLINE_CID, this.cmdlineFactory);
  }
}

Tray.prototype.QueryInterface = ChromeUtils.generateQI([
  "nsIObserver",
  "nsIServerSocketListener",
]);

var tray = null;

var trayBridge = class extends ExtensionCommon.ExtensionAPI {
  onShutdown(isAppShutdown) {
    if (isAppShutdown) {
      return;
    }
    tray?.stop();
    tray = null;
  }

  getAPI() {
    return {
      trayBridge: {
        async start() {
          if (!tray) {
            tray = new Tray();
            tray.start();
          }
        },
      },
    };
  }
};
