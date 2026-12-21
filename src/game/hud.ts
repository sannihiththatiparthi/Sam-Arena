import type { LeaderboardRun } from '../api/leaderboard';

export function renderLeaderboardRows(runs: LeaderboardRun[]): string {
  if (!runs.length) {
    return '<div class="lb-empty">No runs recorded yet.</div>';
  }
  return runs
    .slice(0, 10)
    .map(
      (run, idx) =>
        `<div class="lb-row"><span>#${idx + 1} ${escapeHtml(run.handle)}</span><span>${run.score} pts · W${run.waves_cleared}</span></div>`,
    )
    .join('');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch),
  );
}