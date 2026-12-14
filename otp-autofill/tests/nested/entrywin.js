// GTK4 window with a focused text entry; prints its text whenever it changes.
imports.gi.versions.Gtk = '4.0';
const {Gtk, GLib} = imports.gi;
Gtk.init();
const w = new Gtk.Window({title: 'Sign in', default_width: 400, default_height: 100});
const entry = new Gtk.Entry();
entry.connect('changed', () => print(`ENTRY ${entry.get_text()}`));
w.set_child(entry);
const loop = GLib.MainLoop.new(null, false);
w.connect('close-request', () => { loop.quit(); return false; });
w.present();
entry.grab_focus();
loop.run();
