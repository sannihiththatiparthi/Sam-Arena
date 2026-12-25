import './style.css';
import posthog from 'posthog-js';
import { Game } from './game/Game.ts';

const posthogKey = import.meta.env.VITE_POSTHOG_KEY;
const posthogHost = import.meta.env.VITE_POSTHOG_HOST;
if (posthogKey && posthogHost) {
  posthog.init(posthogKey, {
    api_host: posthogHost,
    defaults: '2026-08-30',
    // Send uncaught errors and unhandled promise rejections to Error Tracking.
    capture_exceptions: true,
    // Resource attributes for the records sent through posthog.logger (PostHog Logs).
    logs: { serviceName: 'sam-arena-web', environment: import.meta.env.MODE },
  });
} else if (import.meta.env.DEV) {
  const missing = posthogKey ? 'VITE_POSTHOG_HOST' : 'VITE_POSTHOG_KEY';
  // Thrown asynchronously so it is reported without stopping the game from booting.
  queueMicrotask(() => {
    throw new Error(
      `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
    );
  });
}

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (!canvas) {
  throw new Error('Canvas #game-canvas not found');
}

// Prevent arrow/space scrolling
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    e.preventDefault();
  }
});

new Game(canvas);
posthog.logger.info('game booted');
