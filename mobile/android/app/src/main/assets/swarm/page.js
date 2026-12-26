// Runs in SWARM's own page before anything else. An Android web view can't
// save a file the page made (a blob: or data: link with `download`), so those
// go to SwarmFiles in pieces, and the member chooses where to keep them.
(() => {
  if (window !== window.top) return;
  const PIECE = 768 * 1024; // divisible by 3, so the base64 pieces join up

  const read = (piece) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(piece);
  });

  const save = async (blob, name) => {
    const files = window.Capacitor.Plugins.SwarmFiles;
    const { id } = await files.start({ name, type: blob.type || 'application/octet-stream' });
    if (!id) return; // the member changed their mind
    try {
      for (let at = 0; at < blob.size; at += PIECE) await files.write({ id, data: await read(blob.slice(at, at + PIECE)) });
      await files.finish({ id });
    } catch (error) {
      await files.abandon({ id });
      throw error;
    }
  };

  /** True when it takes over the link. The page may drop the blob straight after, so it is fetched at once. */
  const take = (link) => {
    if (!link.hasAttribute('download') || !/^(blob|data):/i.test(link.href)) return false;
    const name = link.download || 'swarm-file';
    fetch(link.href).then((response) => response.blob()).then((blob) => save(blob, name))
      .catch((error) => console.error('The file could not be saved', error));
    return true;
  };

  // Most downloads click a link that was never put on the page, which no listener sees.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!take(this)) click.call(this);
  };
  addEventListener('click', (event) => {
    const link = event.target instanceof Element && event.target.closest('a[download]');
    if (link && take(link)) event.preventDefault();
  }, true);
})();
