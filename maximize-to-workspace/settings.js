// Shell discovers new extensions at login. Update its lists even when
// gnome-extensions doesn't know the UUID yet.
import Gio from 'gi://Gio';

const [uuid, action] = ARGV;
const shell = new Gio.Settings({schema_id: 'org.gnome.shell'});
for (const key of ['disabled-extensions', 'enabled-extensions']) {
    const include = key === 'enabled-extensions' && action === 'enable';
    const ids = shell.get_strv(key);
    if (ids.includes(uuid) === include)
        continue;
    if (!shell.set_strv(key, include ? [...ids, uuid] : ids.filter(id => id !== uuid)))
        throw new Error(`Could not update ${key}`);
}
Gio.Settings.sync();
