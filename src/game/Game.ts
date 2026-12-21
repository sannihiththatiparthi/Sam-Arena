import { fetchLeaderboard, submitRun, type LeaderboardRun } from '../api/leaderboard';

export class Game {
  private readonly canvas: HTMLCanvasElement;
  private runSubmitted = false;
  private latestLeaderboard: LeaderboardRun[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  public resetRun(): void {
    this.runSubmitted = false;
  }

  public getLeaderboard(): LeaderboardRun[] {
    return this.latestLeaderboard;
  }

  public async handleGameOver(
    score: number,
    wavesCleared: number,
    durationMs: number,
  ): Promise<void> {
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
      this.latestLeaderboard = await fetchLeaderboard('desert_ruins', 10);
    } catch (err) {
      console.warn('Could not load leaderboard:', err);
    }
  }
}