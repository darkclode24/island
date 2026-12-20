const transparency = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)');
const shell = document.querySelector('.island');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const glint = shell.querySelector('.rim-glint');
let frame;
let pointerX;
let pointerY;

shell.addEventListener('pointermove', (event) => {
  if (motion.matches || transparency.matches || shell.dataset.expanded !== 'true'
    || shell.hasAttribute('data-dragging')) return;
  pointerX = event.clientX;
  pointerY = event.clientY;
  if (frame !== undefined) return;
  frame = requestAnimationFrame(() => {
    frame = undefined;
    const rect = shell.getBoundingClientRect();
    glint.style.transform = `translate3d(${pointerX - rect.left}px, ${pointerY - rect.top}px, 0)`;
  });
});
shell.addEventListener('pointerleave', () => {
  cancelAnimationFrame(frame);
  frame = undefined;
  glint.style.removeProperty('transform');
});
