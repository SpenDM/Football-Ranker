import type { TeamFantasyStats } from '$lib/data/fantasy';

/** The most recent week counts fully; each week before it counts this much less... */
export const RECENCY_STEP = 0.1;
/** ...down to this weight, which every older week keeps. */
export const RECENCY_FLOOR = 0.5;

/** Shown under the formulas so it's clear scores aren't plain season averages. */
export const RECENCY_NOTE = `Per-game averages weight recent weeks more: the latest week ×1, the week before ×${1 - RECENCY_STEP}, and so on down to ×${RECENCY_FLOOR} for older weeks.`;

/** A game's weight in `week` when `latestWeek` is the latest week with games counted. Weeks
 *  are calendar weeks, so a bye still ages a team's earlier games. */
export function recencyWeight(week: number, latestWeek: number): number {
	const weeksAgo = Math.max(0, latestWeek - week);
	// Work in tenths so weights are exact (1 - 3 × 0.1 isn't 0.7 in floating point).
	const steps = Math.round(1 / RECENCY_STEP);
	return Math.max(RECENCY_FLOOR, (steps - weeksAgo) / steps);
}

/** Recency-weighted average of per-game values (sum of weight × value over sum of weights),
 *  or null with no games. */
export function weightedAverage(
	games: { week: number; value: number }[],
	latestWeek: number
): number | null {
	let total = 0;
	let weights = 0;
	for (const { week, value } of games) {
		const w = recencyWeight(week, latestWeek);
		total += w * value;
		weights += w;
	}
	return weights ? total / weights : null;
}

/** The latest week any team has a game counted in (0 before the season). */
export function latestWeekOf(teams: TeamFantasyStats[]): number {
	return Math.max(0, ...teams.flatMap((t) => t.gameLog.map((g) => g.week)));
}

/**
 * Teams with their offense and defense category scores (total, rush, pass) replaced by
 * recency-weighted averages of their game logs, so every ranking built from them weights
 * recent weeks more. Teams with no games keep their stored scores. The supporting per-game
 * stats (yards, TDs, sacks…) aren't in the game logs, so they stay plain season averages.
 */
export function recencyWeightedTeams(
	teams: TeamFantasyStats[],
	latestWeek = latestWeekOf(teams)
): TeamFantasyStats[] {
	return teams.map((team) => {
		const score = (unit: 'offense' | 'defense', split: 'total' | 'rush' | 'pass') =>
			weightedAverage(
				team.gameLog.map((g) => ({ week: g.week, value: g[unit][split] })),
				latestWeek
			) ?? team[unit][split];
		return {
			...team,
			offense: {
				...team.offense,
				total: score('offense', 'total'),
				rush: score('offense', 'rush'),
				pass: score('offense', 'pass')
			},
			defense: {
				...team.defense,
				total: score('defense', 'total'),
				rush: score('defense', 'rush'),
				pass: score('defense', 'pass')
			}
		};
	});
}
