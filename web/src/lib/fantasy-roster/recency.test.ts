import { describe, expect, it } from 'vitest';
import type { GameLogEntry, TeamFantasyStats } from '$lib/data/fantasy';
import { latestWeekOf, recencyWeight, recencyWeightedTeams, weightedAverage } from './recency';

describe('recencyWeight', () => {
	it('is 1 for the latest week, 0.1 less per week before it, and never below 0.5', () => {
		expect([10, 9, 8, 7, 6, 5, 4, 1].map((w) => recencyWeight(w, 10))).toEqual([
			1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.5, 0.5
		]);
	});
});

describe('weightedAverage', () => {
	it('normalizes by the sum of the weights', () => {
		// (1 × 10 + 0.9 × 20) / 1.9
		expect(
			weightedAverage(
				[
					{ week: 2, value: 10 },
					{ week: 1, value: 20 }
				],
				2
			)
		).toBeCloseTo(28 / 1.9, 10);
	});

	it('equals the plain average when every game is old enough to share the floor weight', () => {
		expect(
			weightedAverage(
				[
					{ week: 1, value: 10 },
					{ week: 2, value: 30 }
				],
				12
			)
		).toBe(20);
	});

	it('is null with no games', () => {
		expect(weightedAverage([], 5)).toBeNull();
	});
});

function game(week: number, offense: number, defenseRush = 0): GameLogEntry {
	return {
		week,
		opponent: 'NYJ',
		home: true,
		pointsFor: 0,
		pointsAgainst: 0,
		offense: { total: offense, rush: 0, pass: 0 },
		defense: { total: 0, rush: defenseRush, pass: 0 }
	};
}

function team(abbr: string, gameLog: GameLogEntry[], offense = 0): TeamFantasyStats {
	return {
		abbr,
		games: gameLog.length,
		offense: {
			total: offense,
			rush: 0,
			pass: 0,
			yardsPerGame: 7,
			pointsPerGame: 0,
			rushYardsPerGame: 0,
			rushTdsPerGame: 0,
			passYardsPerGame: 0,
			passTdsPerGame: 0
		},
		defense: {
			total: 0,
			rush: 0,
			pass: 0,
			sacksPerGame: 0,
			takeawaysPerGame: 0,
			pointsAllowedPerGame: 0
		},
		gameLog,
		nextGame: null
	};
}

describe('recencyWeightedTeams', () => {
	it('replaces category scores with weighted game-log averages, aging games through byes', () => {
		// BUF is on bye in week 3, so its week 2 game is two weeks old (×0.8), not one.
		const [buf, mia] = recencyWeightedTeams([
			team('BUF', [game(1, 0), game(2, 200, 6), game(4, 100, 3)]),
			team('MIA', [game(3, 50), game(4, 150)])
		]);
		expect(buf.offense.total).toBeCloseTo((0.7 * 0 + 0.8 * 200 + 100) / 2.5, 10);
		expect(buf.defense.rush).toBeCloseTo((0.8 * 6 + 3) / 2.5, 10);
		expect(mia.offense.total).toBeCloseTo((0.9 * 50 + 150) / 1.9, 10);
		// Supporting stats aren't in the game log, so they're untouched.
		expect(buf.offense.yardsPerGame).toBe(7);
	});

	it('keeps stored scores for a team with no games', () => {
		expect(recencyWeightedTeams([team('BUF', [], 42)])[0].offense.total).toBe(42);
	});

	it('finds the latest week across every team', () => {
		expect(latestWeekOf([team('BUF', [game(3, 0)]), team('MIA', [game(5, 0)])])).toBe(5);
		expect(latestWeekOf([])).toBe(0);
	});
});
