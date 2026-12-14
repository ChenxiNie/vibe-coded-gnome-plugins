// Minimal GTK4 window with a given title (no Gtk.Application => no D-Bus).
imports.gi.versions.Gtk = '4.0';
const {Gtk, GLib} = imports.gi;
Gtk.init();
const title = ARGV[0] ?? 'test';
const w = new Gtk.Window({title, default_width: 400, default_height: 300});
w.set_child(new Gtk.Label({label: title}));
const loop = GLib.MainLoop.new(null, false);
w.connect('close-request', () => { loop.quit(); return false; });
w.present();
loop.run();
