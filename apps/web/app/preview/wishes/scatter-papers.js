const actionGap = 6;
const gripSize = 44;

// Automatic layouts fit the whole sheet. A hand-placed sheet only needs a grip inside the frame.
function paperSpace(note, field, corner) {
  const width = note.offsetWidth;
  const height = note.offsetHeight;
  const angle = (Math.abs(parseFloat(note.style.getPropertyValue('--wb-rest-angle'))) * Math.PI) / 180;
  const boxWidth = width * Math.cos(angle) + height * Math.sin(angle);
  const boxHeight = height * Math.cos(angle) + width * Math.sin(angle);
  const overhangX = Math.max(0, width - gripSize);
  const overhangY = Math.max(0, height - gripSize);
  const travelX = Math.max(0, field.width - boxWidth - 2);
  const travelY = Math.max(0, field.height - boxHeight - 2);
  return {
    left: 1 + (boxWidth - width) / 2,
    top: 1 + (boxHeight - height) / 2,
    travelX,
    travelY,
    minX: -overhangX,
    minY: -overhangY,
    maxX: travelX + overhangX,
    maxY: travelY + overhangY,
    besideActions: corner.left - field.left - actionGap - boxWidth - 1,
    aboveActions: Math.max(0, corner.top - field.top - actionGap - boxHeight - 1),
    narrow: boxWidth > field.width * 0.7
  };
}

function constrainDrop(space, left, top) {
  let x = Math.max(space.minX, Math.min(space.maxX, left));
  let y = Math.max(space.minY, Math.min(space.maxY, top));
  if (x > space.besideActions && y > space.aboveActions) {
    // Slide along the nearer edge, including when part of the sheet is outside the frame.
    if (space.besideActions >= space.minX && x - space.besideActions < y - space.aboveActions) {
      x = space.besideActions;
    } else {
      y = space.aboveActions;
    }
  }
  return { x, y };
}

function paperPosition(note, space) {
  if (note.hasAttribute('data-placed')) {
    return constrainDrop(
      space,
      space.minX + Number(note.dataset.x) * (space.maxX - space.minX),
      space.minY + Number(note.dataset.y) * (space.maxY - space.minY)
    );
  }
  const x = Number(note.dataset.x) * space.travelX;
  const drop = space.narrow ? (note.dataset.narrowY ?? note.dataset.y) : note.dataset.y;
  return { x, y: Number(drop) * (x > space.besideActions ? space.aboveActions : space.travelY) };
}

export function isPaperGrid(surface) {
  return surface.ownerDocument?.defaultView?.getComputedStyle(surface).display === 'grid';
}

export function layoutPapers(surface, actions) {
  if (isPaperGrid(surface)) {
    updateReadablePapers(surface, surface.getBoundingClientRect());
    return;
  }
  const field = surface.getBoundingClientRect();
  const corner = actions.getBoundingClientRect();
  const positions = Array.from(surface.querySelectorAll('.wb-note'), (note) => {
    const space = paperSpace(note, field, corner);
    const { x, y } = paperPosition(note, space);
    return { note, left: x + space.left, top: y + space.top };
  });
  for (const { note, left, top } of positions) {
    note.style.setProperty('--wb-x', left.toFixed(2) + 'px');
    note.style.setProperty('--wb-y', top.toFixed(2) + 'px');
  }
  updateReadablePapers(surface, field);
}

export function liftPaper(surface, actions, note) {
  const field = surface.getBoundingClientRect();
  const corner = actions.getBoundingClientRect();
  const space = paperSpace(note, field, corner);
  const start = paperPosition(note, space);
  let drop = start;
  surface.style.setProperty('--wb-reserved-width', field.right - corner.left + actionGap + 'px');
  surface.style.setProperty('--wb-reserved-height', field.bottom - corner.top + actionGap + 'px');
  note.dataset.dragging = '';
  return {
    move(dx, dy) {
      drop = constrainDrop(space, start.x + dx, start.y + dy);
      note.style.translate = `${drop.x - start.x}px ${drop.y - start.y}px`;
    },
    finish(commit) {
      delete note.dataset.dragging;
      note.style.removeProperty('translate');
      if (!commit) return;
      note.dataset.placed = '';
      note.dataset.x = (drop.x - space.minX) / (space.maxX - space.minX || 1);
      note.dataset.y = (drop.y - space.minY) / (space.maxY - space.minY || 1);
      delete note.dataset.narrowY;
      const front = Number(surface.style.getPropertyValue('--wb-front-layer')) + 1;
      surface.style.setProperty('--wb-front-layer', front);
      note.style.setProperty('--wb-paper-layer', front);
      layoutPapers(surface, actions);
    }
  };
}

function layer(note) {
  return Number(note.style.getPropertyValue('--wb-paper-layer'));
}

// Test the rotated sheets in board stacking order, including on portions of the board outside the viewport.
function updateReadablePapers(surface, field) {
  const sheets = Array.from(surface.querySelectorAll('.wb-note'), (note) => {
    const box = note.getBoundingClientRect();
    const angle = (parseFloat(note.style.getPropertyValue('--wb-rest-angle')) * Math.PI) / 180;
    const range = note.ownerDocument.createRange();
    range.selectNodeContents(note.querySelector('[data-note-title]'));
    return {
      note,
      box,
      layer: layer(note),
      button: note.querySelector('[data-open]'),
      lines: Array.from(range.getClientRects()),
      cx: box.left + box.width / 2,
      cy: box.top + box.height / 2,
      width: note.offsetWidth,
      height: note.offsetHeight,
      cos: Math.cos(angle),
      sin: Math.sin(angle)
    };
  }).sort((a, b) => b.layer - a.layer);

  for (const [index, sheet] of sheets.entries()) {
    const blockers = sheets
      .slice(0, index)
      .filter(
        ({ box }) =>
          box.left < sheet.box.right &&
          box.right > sheet.box.left &&
          box.top < sheet.box.bottom &&
          box.bottom > sheet.box.top
      );
    const visible = (x, y) =>
      !blockers.some((other) => {
        const dx = x - other.cx,
          dy = y - other.cy;
        return (
          Math.abs(dx * other.cos + dy * other.sin) < other.width / 2 &&
          Math.abs(dy * other.cos - dx * other.sin) < other.height / 2
        );
      });
    // Require most of each title line as well as more than half of the paper itself.
    const titleReadable = sheet.lines.every((line) => {
      let clear = 0;
      for (let i = 0; i < 8; i++) {
        if (visible(line.left + ((i + 0.5) * line.width) / 8, line.top + line.height / 2)) clear++;
      }
      return clear >= 7;
    });
    let clearCells = 0;
    if (blockers.length && titleReadable) {
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 7; col++) {
          const dx = ((col - 3) * sheet.width) / 7,
            dy = ((row - 3) * sheet.height) / 7;
          if (visible(sheet.cx + dx * sheet.cos - dy * sheet.sin, sheet.cy + dx * sheet.sin + dy * sheet.cos))
            clearCells++;
        }
      }
    }
    sheet.button.disabled = blockers.length > 0 && (!titleReadable || clearCells < 27);
    // A sliver left inside the frame is draggable, but doesn't count as a showing.
    if (
      !surface.inert &&
      !surface.dataset?.covered &&
      !sheet.button.disabled &&
      sheet.width > 0 &&
      sheet.height > 0 &&
      sheet.lines.length > 0 &&
      sheet.lines.every(
        (line) =>
          line.width > 0 &&
          line.height > 0 &&
          line.left >= field.left &&
          line.right <= field.right &&
          line.top >= field.top &&
          line.bottom <= field.bottom
      )
    ) {
      sheet.note.dataset.shown = '';
    }
  }
}

// Keep the collection intact. A paper only counts once its title was readable.
export function nextPaperStack(wishes, shown, size) {
  if (wishes.every((wish) => shown.has(wish.id))) shown.clear();
  return [...wishes].sort((a, b) => Number(shown.has(a.id)) - Number(shown.has(b.id))).slice(0, size);
}

export function scatterPapers(surface, actions, animate = false) {
  const stack = Array.from(surface.querySelectorAll('.wb-note'));
  const newRound = stack.every((note) => note.hasAttribute('data-shown'));
  for (let i = stack.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [stack[i], stack[j]] = [stack[j], stack[i]];
  }
  // Stable sort preserves the random order within each group. The last sheet sits on top.
  const priority = (note) =>
    newRound ? note.querySelector('[data-open]').disabled : !note.hasAttribute('data-shown');
  stack.sort((a, b) => Number(priority(a)) - Number(priority(b)));
  if (newRound) {
    for (const note of stack) delete note.dataset.shown;
  }
  surface.style.setProperty('--wb-front-layer', stack.length);
  const points = [];
  // Give the front sheets first choice of space, then tuck the rest into the gaps.
  const aspect = surface.clientWidth / Math.max(1, surface.clientHeight);
  for (let i = stack.length - 1; i >= 0; i--) {
    const note = stack[i];
    let best,
      bestDistance = -1;
    for (let probe = 0; probe < 14; probe++) {
      const x = Math.random(),
        y = Math.random();
      const distance = points.reduce(
        (nearest, p) => Math.min(nearest, ((p.x - x) * aspect) ** 2 + (p.y - y) ** 2),
        Infinity
      );
      if (distance > bestDistance) {
        best = { x, y };
        bestDistance = distance;
      }
    }
    if (stack.length >= 4) {
      if (i === 0) best.y = 0;
      if (i === 1) best.x = 1;
      if (i === 2) best = { x: 0, y: 1 };
    }
    points.push(best);
    delete note.dataset.placed;
    note.dataset.x = best.x;
    note.dataset.y = best.y;
    // Keep phone slots independent of stacking changes when another sheet is moved.
    const depth = stack.length - 1 - i;
    if (depth < 3) note.dataset.narrowY = [0.45, 0, 0.9][depth] + best.y * 0.1;
    else delete note.dataset.narrowY;
    note.style.setProperty('--wb-paper-layer', i + 1);
  }
  if (isPaperGrid(surface)) {
    // Put unseen sheets first in both reading and keyboard order.
    surface.append(...stack.reverse());
    surface.scrollTop = 0;
  }
  layoutPapers(surface, actions);
  for (const note of stack) {
    note.getAnimations().forEach((animation) => animation.cancel());
    if (animate) note.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
  }
}
