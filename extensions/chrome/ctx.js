// Tiny always-on content script: remembers where the user last right-clicked so
// the "Start reading from here" context-menu item knows where "here" is (the
// contextMenus click event carries no coordinates). Shares the isolated world
// with content.js, which reads window.__ttsReaderCtx.
//
// Ctrl+Shift+click on a sentence starts reading from that sentence directly.
(() => {
  const remember = (e) => {
    window.__ttsReaderCtx = { x: e.clientX, y: e.clientY, target: e.target, at: Date.now() };
  };
  const isChord = (e) => e.button === 0 && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;

  document.addEventListener('contextmenu', remember, true);

  // Shift+mousedown would extend the text selection; swallow it for the chord.
  document.addEventListener('mousedown', (e) => {
    if (isChord(e) && !document.body?.classList.contains('no-read-bookr')) e.preventDefault();
  }, true);

  document.addEventListener('click', (e) => {
    if (!isChord(e)) return;
    // Page opted out of being read: leave the click alone.
    if (document.body?.classList.contains('no-read-bookr')) return;
    // Clicks on our own transport bar stay normal clicks.
    if (e.target?.closest?.('#tts-reader-host')) return;
    // Stop links opening in a new tab and the page reacting to the click.
    e.preventDefault();
    e.stopPropagation();
    remember(e);
    try { chrome.runtime.sendMessage({ type: 'TTS_START_HERE' }); } catch { /* extension reloaded */ }
  }, true);
})();
