export class Game {
  private readonly canvas: HTMLCanvasElement;
  private runSubmitted = false;
  private latestLeaderboard: LeaderboardRun[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }