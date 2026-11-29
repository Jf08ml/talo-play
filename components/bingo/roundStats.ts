/** What my last round in a room left, for the progress applied on the results (`roomId:gameNo` → stats). */
export const roundStatsCache = new Map<string, { rightMarks: number; wrongTaps: number; maxCombo: number; helpers: string[]; stamps: number; cards: number }>();
