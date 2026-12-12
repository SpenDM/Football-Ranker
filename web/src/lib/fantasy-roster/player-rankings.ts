import type { FantasyPlayer, PlayerPosition, TeamFantasyStats } from '$lib/data/fantasy';
import { teamsByAbbr } from '$lib/data/teams';
import {
	byeRows,
	gameBreakdown,
	type GameBreakdown,
	type RankIndex,
	type Split
} from './team-rankings';
import { gameInWeek, isBye } from './schedule';
import { latestWeekOf, weightedAverage } from './recency';

export type SlotId = 'QB' | 'RB' | 'WR' | 'TE' | 'FLEX' | 'DST' | 'K';

/** A fantasy roster slot and the positions that can fill it (none for D/ST, which is a team). */
export type Slot = {
	id: SlotId;
	label: string;
	positions: PlayerPosition[];
	/** How the matchup score is calculated, shown above the lists. */
	formula: string;
};

const playerFormula = (allowed: string) =>
	`Matchup score: the player's recency-weighted points per game (missed games in the last ${RECENT_DNP_WEEKS} weeks count as 0) × the opponent's ${allowed} defense rank (by PPR points allowed) scaled from ×${MIN_FACTOR} (#1, toughest) to ×${MAX_FACTOR} (#32).`;

/** Games a player missed within this many latest weeks count as 0 points in matchup scores. */
export const RECENT_DNP_WEEKS = 3;

/** Matchup multipliers for the toughest and the softest defense. */
export const MIN_FACTOR = 0.6;
export const MAX_FACTOR = 1.4;

export const SLOTS: Slot[] = [
	{
		id: 'QB',
		label: 'QB',
		positions: ['QB'],
		formula: playerFormula('overall (rushing + passing)')
	},
	{
		id: 'RB',
		label: 'RB',
		positions: ['RB'],
		formula: playerFormula('rushing')
	},
	{
		id: 'WR',
		label: 'WR',
		positions: ['WR'],
		formula: playerFormula('passing')
	},
	{
		id: 'TE',
		label: 'TE',
		positions: ['TE'],
		formula: playerFormula('passing')
	},
	{
		id: 'FLEX',
		label: 'FLEX',
		positions: ['RB', 'WR', 'TE'],
		formula: playerFormula('rushing (for RBs) or passing (for WRs and TEs)')
	},
	{
		id: 'DST',
		label: 'D/ST',
		positions: [],
		formula:
			"Matchup score: the opponent's overall offense rank minus this defense's overall rank (#D v #O)."
	},
	{
		id: 'K',
		label: 'K',
		positions: ['K'],
		formula: playerFormula('overall (rushing + passing)')
	}
];

/** Which defense split a position's matchups are judged by. */
export const MATCHUP_SPLIT: Record<PlayerPosition, Split> = {
	QB: 'total',
	RB: 'rush',
	WR: 'pass',
	TE: 'pass',
	K: 'total'
};

/** A player (or a D/ST) in a slot's lists. */
export type PlayerEntry = {
	/** Player id, or "DST-<team>" for a D/ST. */
	id: string;
	name: string;
	/** Team abbreviation. */
	team: string;
	/** "QB" … "K", or "D/ST". */
	position: string;
	games: number;
	/** Fantasy points per game played, weighting recent weeks more (see recency.ts). */
	average: number;
	/** Game-by-game points (including team games the player missed), then the selected week's
	 *  game. */
	breakdown: GameBreakdown[];
	/** What each breakdown row's opponent rank is in, e.g. "rushing defense rank". */
	opponentRankLabel: string;
	/** The selected week's matchup (a 0 for a bye), or null once the team has no games left. */
	matchup: Matchup | null;
};

/** Higher is better. */
export type Matchup = {
	opponent: string;
	home: boolean;
	score: number;
	detail: string;
	/** The team is on bye that week: a score of 0, listed after every team that plays. */
	bye?: boolean;
};

/** The matchup of a team on bye in the selected week. */
const BYE_MATCHUP: Matchup = { opponent: '', home: false, score: 0, detail: 'BYE', bye: true };

/** A row in one of a slot's lists. */
export type RankedPlayer = {
	entry: PlayerEntry;
	rank: number;
	score: number;
	scoreText: string;
	detail: string;
};

/** Fantasy points a defense allows per game in a split; "total" is rushing plus passing. */
export function pointsAllowed(team: TeamFantasyStats, split: Split): number {
	return split === 'total' ? team.defense.rush + team.defense.pass : team.defense[split];
}

/** Every defense's rank by fantasy points allowed in each split (1 = fewest allowed). */
export function allowedRanks(teams: TeamFantasyStats[]): Record<Split, Map<string, number>> {
	const rank = (split: Split) =>
		new Map(
			[...teams]
				.sort(
					(a, b) =>
						pointsAllowed(a, split) - pointsAllowed(b, split) || a.abbr.localeCompare(b.abbr)
				)
				.map((t, i) => [t.abbr, i + 1])
		);
	return { total: rank('total'), rush: rank('rush'), pass: rank('pass') };
}

const SPLIT_NAMES: Record<Split, string> = {
	total: 'overall defense rank (PPR allowed)',
	rush: 'rushing defense rank',
	pass: 'passing defense rank'
};

const vsOrAt = (home: boolean) => (home ? 'vs' : '@');

/** A defense's matchup multiplier: rank 1 (fewest allowed) → MIN_FACTOR, last → MAX_FACTOR. */
export function matchupFactor(rank: number, teamCount = 32): number {
	return MIN_FACTOR + ((MAX_FACTOR - MIN_FACTOR) * (rank - 1)) / (teamCount - 1);
}

/**
 * @param latestWeek The latest week with games counted: games are weighted by how many weeks
 *   before it they were, and DNPs from the last RECENT_DNP_WEEKS weeks count as 0-point games
 *   in the matchup score.
 * @param week The week to judge the matchup for (the team's next game by default).
 */
export function playerEntry(
	player: FantasyPlayer,
	teams: Map<string, TeamFantasyStats>,
	allowed: Record<Split, Map<string, number>>,
	latestWeek: number,
	week: number | null = null
): PlayerEntry {
	const split = MATCHUP_SPLIT[player.position];
	const opponentRank = allowed[split];
	const team = teams.get(player.team);
	const played = new Set(player.gameLog.map((g) => g.week));
	const breakdown: GameBreakdown[] = [
		...player.gameLog.map((g) => ({
			week: g.week,
			opponent: g.opponent,
			home: g.home,
			score: g.points as number | null,
			opponentRank: opponentRank.get(g.opponent)
		})),
		// The current team's games the player sat out.
		...(team?.gameLog ?? [])
			.filter((g) => !played.has(g.week))
			.map((g) => ({
				week: g.week,
				opponent: g.opponent,
				home: g.home,
				score: null,
				didNotPlay: true,
				opponentRank: opponentRank.get(g.opponent)
			}))
	].sort((a, b) => a.week - b.week);

	// Byes aren't missed games, so they don't count here (or anywhere else).
	const recentDnps = breakdown.filter(
		(g) => g.didNotPlay && g.week > latestWeek - RECENT_DNP_WEEKS
	);
	const playedGames = player.gameLog.map((g) => ({ week: g.week, value: g.points }));
	const average = weightedAverage(playedGames, latestWeek) ?? player.average;
	const matchupAverage =
		weightedAverage(
			[...playedGames, ...recentDnps.map((g) => ({ week: g.week, value: 0 }))],
			latestWeek
		) ?? 0;
	if (team) breakdown.push(...byeRows(team, week));

	const next = team ? gameInWeek(team, week) : null;
	let matchup: Matchup | null = null;
	if (team && isBye(team, week)) {
		matchup = BYE_MATCHUP;
	} else if (next && teams.has(next.opponent)) {
		const rank = opponentRank.get(next.opponent) ?? teams.size;
		const factor = matchupFactor(rank, teams.size);
		breakdown.push({ ...next, score: null, opponentRank: rank });
		matchup = {
			opponent: next.opponent,
			home: next.home,
			score: matchupAverage * factor,
			detail: `${vsOrAt(next.home)} ${next.opponent} · #${rank} · ×${factor.toFixed(2)}`
		};
	}
	breakdown.sort((a, b) => a.week - b.week);

	return {
		id: player.id,
		name: player.name,
		team: player.team,
		position: player.position,
		games: player.games,
		average,
		breakdown,
		opponentRankLabel: SPLIT_NAMES[split],
		matchup
	};
}

/** A team's D/ST: its opponent's overall offense rank minus its overall defense rank, for the
 *  game in `week` (its next game by default), or 0 on a bye. */
export function dstEntry(
	team: TeamFantasyStats,
	teams: Map<string, TeamFantasyStats>,
	ranks: RankIndex,
	week: number | null = null
): PlayerEntry {
	const next = gameInWeek(team, week);
	let matchup: Matchup | null = null;
	if (isBye(team, week)) {
		matchup = BYE_MATCHUP;
	} else if (next && teams.has(next.opponent)) {
		const defenseRank = ranks.defense.total.get(team.abbr) ?? 0;
		const offenseRank = ranks.offense.total.get(next.opponent) ?? 0;
		matchup = {
			opponent: next.opponent,
			home: next.home,
			score: offenseRank - defenseRank,
			detail: `${vsOrAt(next.home)} ${next.opponent} · #${defenseRank} v #${offenseRank}`
		};
	}
	return {
		id: `DST-${team.abbr}`,
		name: `${teamsByAbbr.get(team.abbr)?.nickname ?? team.abbr} D/ST`,
		team: team.abbr,
		position: 'D/ST',
		games: team.games,
		average: team.defense.total,
		breakdown: gameBreakdown(team, 'defense', 'total', ranks, week),
		opponentRankLabel: 'overall offense rank',
		matchup
	};
}

/** Everyone who can fill a slot, with matchups for `week` (each team's next game by default). */
export function slotEntries(
	slot: Slot,
	players: FantasyPlayer[],
	teamStats: TeamFantasyStats[],
	ranks: RankIndex,
	week: number | null = null
): PlayerEntry[] {
	const teams = new Map(teamStats.map((t) => [t.abbr, t]));
	if (slot.id === 'DST') return teamStats.map((t) => dstEntry(t, teams, ranks, week));
	const allowed = allowedRanks(teamStats);
	const latestWeek = latestWeekOf(teamStats);
	return players
		.filter((p) => slot.positions.includes(p.position))
		.map((p) => playerEntry(p, teams, allowed, latestWeek, week));
}

const games = (e: PlayerEntry) => `${e.games} G`;

/** Best points per game first; ties are broken by name. */
export function topPerformers(entries: PlayerEntry[], showPosition = false): RankedPlayer[] {
	return [...entries]
		.sort((a, b) => b.average - a.average || a.name.localeCompare(b.name))
		.map((entry, i) => ({
			entry,
			rank: i + 1,
			score: entry.average,
			scoreText: entry.average.toFixed(1),
			detail: showPosition ? `${entry.position} · ${games(entry)}` : games(entry)
		}));
}

/** Players with a game (or a bye) in the selected week, best (highest) matchup score first.
 *  Byes score 0 and come after everyone who plays (D/ST scores can be negative). */
export function bestMatchups(entries: PlayerEntry[]): RankedPlayer[] {
	return entries
		.filter((e): e is PlayerEntry & { matchup: Matchup } => e.matchup !== null)
		.sort(
			(a, b) =>
				Number(!!a.matchup.bye) - Number(!!b.matchup.bye) ||
				b.matchup.score - a.matchup.score ||
				b.average - a.average ||
				a.name.localeCompare(b.name)
		)
		.map((entry, i) => ({
			entry,
			rank: i + 1,
			score: entry.matchup.score,
			// D/ST scores are whole rank differences.
			scoreText:
				entry.position === 'D/ST' || entry.matchup.bye
					? String(entry.matchup.score).replace('-', '−')
					: entry.matchup.score.toFixed(1),
			detail: entry.matchup.detail
		}));
}

/** Re-number a filtered list from 1. */
export function renumber(rows: RankedPlayer[]): RankedPlayer[] {
	return rows.map((row, i) => ({ ...row, rank: i + 1 }));
}

/**
 * Entries whose name matches the query (case-insensitive); for a D/ST, the team's city also
 * matches. Names with a word starting with the query come first.
 */
export function searchEntries(query: string, entries: PlayerEntry[], limit = 8): PlayerEntry[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const text = (e: PlayerEntry) =>
		(e.position === 'D/ST'
			? `${teamsByAbbr.get(e.team)?.name ?? e.team} D/ST`
			: e.name
		).toLowerCase();
	const wordStarts = (e: PlayerEntry) =>
		text(e)
			.split(/[\s.'-]+/)
			.some((w) => w.startsWith(q));
	return entries
		.filter((e) => text(e).includes(q))
		.sort(
			(a, b) =>
				Number(wordStarts(b)) - Number(wordStarts(a)) ||
				b.average - a.average ||
				a.name.localeCompare(b.name)
		)
		.slice(0, limit);
}
