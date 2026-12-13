export async function animatePaperFlight(board, card, paperColor, direction, sheet) {
  const flight = board.querySelector('[data-flight]');
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const bounds = card.getBoundingClientRect();
  const final = sheet.getBoundingClientRect();
  const area = sheet.parentElement.getBoundingClientRect();
  const content = sheet.firstElementChild.matches('[data-detail-scroll]')
    ? sheet.querySelector('[data-detail-content]')
    : sheet.firstElementChild;
  const cardStyle = getComputedStyle(card);
  const width = parseFloat(cardStyle.width);
  const height = parseFloat(cardStyle.height);
  if (!(width > 0 && height > 0)) return;
  const x = bounds.left + bounds.width / 2;
  const y = bounds.top + bounds.height / 2;
  const rotation = parseFloat(cardStyle.rotate) || 0;
  // Continue from the visible lift, even if the click came mid-transition.
  const lift = getComputedStyle(card.querySelector('[data-paper-face]')).transform;
  const startTransform = 'rotate(' + rotation + 'deg)' + (lift === 'none' ? '' : ' ' + lift);
  const moving = card.cloneNode(true);
  moving.querySelector('[data-open]').remove();
  moving.classList.add('wb-flight-paper');
  moving.style.removeProperty('rotate');
  for (const name of ['data-wish', 'data-extracting', 'data-removed']) moving.removeAttribute(name);
  Object.assign(moving.style, {
    left: x - area.left - width / 2 + 'px',
    top: y - area.top - height / 2 + 'px',
    width: width + 'px',
    height: height + 'px'
  });
  moving.style.setProperty('--wb-note', paperColor);
  const previewInk = moving.querySelector('[data-paper-ink]');
  flight.append(moving);
  flight.hidden = false;
  board.dataset.paperMotion = 'flight';
  if (direction === 'normal') card.dataset.extracting = 'flight';
  sheet.style.removeProperty('visibility');

  const landing =
    'translate(' +
    (final.left + final.width / 2 - x) +
    'px, ' +
    (final.top + final.height / 2 - y) +
    'px) rotate(0deg) scale(' +
    final.width / width +
    ', ' +
    final.height / height +
    ')';
  const flightDuration = 510;
  const landingFraction = 0.72;
  const landingTime = flightDuration * landingFraction;
  const revealDuration = 185;
  const duration = landingTime + revealDuration;
  const play = (element, frames, { delay = 0, duration: phaseDuration, easing = 'linear' }) => {
    // Mirror each phase around the end of the common timeline.
    const start = direction === 'reverse' ? duration - delay - phaseDuration : delay;
    return element.animate(frames, {
      direction,
      delay: Math.max(0, start),
      duration: phaseDuration,
      easing,
      fill: 'both'
    });
  };
  const movement = play(
    moving,
    [
      {
        transform: startTransform,
        opacity: 1,
        easing: 'ease-out'
      },
      { transform: landing, opacity: 1, offset: landingFraction },
      { transform: landing, opacity: 0 }
    ],
    { duration: flightDuration }
  );
  const fadePreviewInk = play(previewInk, [{ opacity: 1 }, { opacity: 1, offset: 0.32 }, { opacity: 0 }], {
    duration: landingTime
  });
  const revealSheet = play(sheet, [{ opacity: 0 }, { opacity: 1 }], { delay: landingTime, duration: 1 });
  const revealContent = play(
    content,
    [
      { opacity: 0, transform: 'translateY(-.27rem)' },
      { opacity: 1, transform: 'none' }
    ],
    { delay: landingTime, duration: revealDuration, easing: 'ease-out' }
  );
  const animations = [movement, fadePreviewInk, revealSheet, revealContent];
  const stopForReducedMotion = (event) => {
    if (event.matches) animations.forEach((animation) => animation.cancel());
  };
  motionPreference.addEventListener('change', stopForReducedMotion);
  await Promise.allSettled(animations.map((animation) => animation.finished));
  motionPreference.removeEventListener('change', stopForReducedMotion);
  if (direction === 'reverse') sheet.style.visibility = 'hidden';
  revealSheet.cancel();
  revealContent.cancel();
}
