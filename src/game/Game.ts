import { fetchLeaderboard, submitRun } from '../api/leaderboard';

private runSubmitted = false;

private async handleGameOver(score: number, wavesCleared: number, durationMs: number): Promise<void> {
  if (this.runSubmitted) return;
  this.runSubmitted = true;

  const handle = (localStorage.getItem('sam_handle') || 'Guest').trim() || 'Guest';

  try {
    await submitRun({
      handle,
      arena_id: 'desert_ruins',
      score,
      waves_cleared: wavesCleared,
      duration_ms: durationMs,
    });
  } catch (err) {
    console.warn('Could not submit run to leaderboard:', err);
  }

  try {
    const runs = await fetchLeaderboard('desert_ruins', 10);
    // Pass `runs` into your HUD / game-over leaderboard element
    void runs;
  } catch (err) {
    console.warn('Could not load leaderboard:', err);
  }
}