// Newer Node versions have a sessionStorage of their own, shared by everything in a test file.
// In a browser it belongs to one tab, and the store keeps the tab's own autosave there, so it
// would make every "new tab" in a test look like a reload. Tests that need one bring their own.
Reflect.deleteProperty(globalThis, "sessionStorage");
