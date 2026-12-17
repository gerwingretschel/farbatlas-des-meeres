(() => {
  const content = document.querySelector('#content');
  const indicator = document.querySelector('#datasetIndicator');
  if (!content || !indicator) return;

  const hasNoDataset = () =>
    indicator.textContent.includes('Kein Datensatz geladen oder im Cache vorhanden.');

  function updateStarterCards() {
    if (!hasNoDataset()) return;

    content.querySelector('.card.click[data-v="Pflanzen"]')?.remove();

    const animalsCard = content.querySelector('.card.click[data-v="Tiere"]');
    if (!animalsCard) return;

    const title = animalsCard.querySelector('h3');
    if (title && title.textContent !== 'Datensatz laden') {
      title.textContent = 'Datensatz laden';
    }
    const titleRow = animalsCard.querySelector('.group-title-row');
    if (titleRow) {
      titleRow.style.justifyContent = 'center';
      titleRow.style.paddingRight = '0';
    }
    if (title) {
      title.style.width = '100%';
      title.style.textAlign = 'center';
    }
    animalsCard.querySelector('.academic-link')?.remove();
    animalsCard.querySelector('.pill')?.remove();
  }

  content.addEventListener('click', event => {
    if (!hasNoDataset()) return;
    if (event.target.closest('.edit-group, .image-pick, .trash-card')) return;

    const animalsCard = event.target.closest('.card.click[data-v="Tiere"]');
    if (!animalsCard) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    const panel = document.querySelector('#datasetPanel');
    if (panel) {
      panel.classList.remove('hidden');
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.querySelector('#openDatasetName')?.focus({ preventScroll: true });
    }
  }, true);

  const observer = new MutationObserver(updateStarterCards);
  observer.observe(content, { childList: true, subtree: true });
  observer.observe(indicator, { childList: true, subtree: true, characterData: true });
  updateStarterCards();
})();
