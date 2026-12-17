(() => {
  const atlas = document.querySelector('#atlas');
  const atlasButton = document.querySelector('#atlasBtn');
  if (!atlas || !atlasButton) return;

  function closeOpenMenus() {
    document.querySelectorAll('.access-stack section:not(.hidden)')
      .forEach(panel => panel.classList.add('hidden'));
    document.querySelectorAll('.access-stack details[open]')
      .forEach(details => { details.open = false; });
    document.querySelector('#importPanel')?.classList.add('collapsed');
  }

  atlasButton.addEventListener('click', closeOpenMenus, true);

  const observer = new MutationObserver(() => {
    if (!atlas.classList.contains('hidden')) closeOpenMenus();
  });
  observer.observe(atlas, { attributes: true, attributeFilter: ['class'] });
})();
