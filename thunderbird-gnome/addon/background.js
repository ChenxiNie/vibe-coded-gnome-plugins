// All the work happens in the privileged experiment (api/implementation.js):
// WebExtension APIs can't stop a window from closing or hide it.
messenger.trayBridge.start();
