// Integration test for players-service.mergePlayers().
//
// Run with:  node scripts/test-merge-players.js   (needs DB_USERNAME/DB_PASSWORD)
//
// Creates throwaway players/matches/entrants/standings/ratings, merges them,
// asserts the outcome, and deletes everything it made in a finally block.
// Nothing real is touched — every doc is tagged MERGE_TEST_TAG.
const path = require('path');
const API = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API, '.env') });
const mongoose = require('mongoose');

const TAG = 'ZZ_MERGE_TEST_' + Date.now();

let failures = 0;
function check(cond, msg) {
    if (!cond) failures += 1;
    console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`);
}

(async () => {
    await mongoose.connect(
        `mongodb+srv://${process.env.DB_USERNAME}:${process.env.DB_PASSWORD}@cluster0.vdh52.mongodb.net/Fighters-Edge?retryWrites=true`,
        { serverSelectionTimeoutMS: 8000, useNewUrlParser: true, useUnifiedTopology: true, useCreateIndex: true }
    );

    const Player = require(path.join(API, 'models/players'));
    const Match = require(path.join(API, 'models/matches'));
    const TournamentMatch = require(path.join(API, 'models/tournament-matches'));
    const TournamentEntrant = require(path.join(API, 'models/tournament-entrants'));
    const TournamentStanding = require(path.join(API, 'models/tournament-standings'));
    const PlayerRating = require(path.join(API, 'models/player-ratings'));
    const playerService = require(path.join(API, 'service/players-service'));

    const made = { Player: [], Match: [], TournamentMatch: [], TournamentEntrant: [], TournamentStanding: [], PlayerRating: [] };
    const OID = mongoose.Types.ObjectId;
    const gameId = new OID();
    const tournamentId = new OID();

    try {
        const from = await Player.create({ Name: TAG + '_FROM', Slug: TAG.toLowerCase() + '-from' });
        const to = await Player.create({ Name: TAG + '_TO', Slug: TAG.toLowerCase() + '-to' });
        const mate = await Player.create({ Name: TAG + '_TEAMMATE', Slug: TAG.toLowerCase() + '-mate' });
        made.Player.push(from._id, to._id, mate._id);

        // THE critical case: a team entry where FROM sits beside a teammate.
        const teamMatch = await Match.create({
            Team1Players: [{ Id: from._id, Slot: 1 }, { Id: mate._id, Slot: 2 }],
            Team2Players: [{ Id: new OID(), Slot: 1 }],
        });
        const soloMatch = await Match.create({
            Team1Players: [{ Id: new OID(), Slot: 1 }],
            Team2Players: [{ Id: from._id, Slot: 1 }],
        });
        made.Match.push(teamMatch._id, soloMatch._id);

        const tMatch = await TournamentMatch.create({
            TournamentId: tournamentId,
            Team1Players: [{ Id: from._id, Slot: 1 }, { Id: mate._id, Slot: 2 }],
            Team2Players: [{ Id: new OID(), Slot: 1 }],
        });
        made.TournamentMatch.push(tMatch._id);

        const entrant = await TournamentEntrant.create({
            TournamentId: tournamentId, StartggEntrantId: 999000001, RawName: TAG, PlayerId: from._id,
        });
        made.TournamentEntrant.push(entrant._id);

        const standing = await TournamentStanding.create({
            TournamentId: tournamentId, EntrantId: entrant._id, PlayerId: from._id, Placement: 3,
        });
        made.TournamentStanding.push(standing._id);

        // Both hold a rating for the SAME game -> unique (PlayerId, GameId)
        // would reject the repoint; the merge must drop FROM's copy.
        const rFrom = await PlayerRating.create({
            PlayerId: from._id, GameId: gameId, Rating: 1700, RatingDeviation: 90,
            Volatility: 0.06, ConservativeRating: 1520, Wins: 3, Losses: 1, MatchesRated: 4,
        });
        const rTo = await PlayerRating.create({
            PlayerId: to._id, GameId: gameId, Rating: 1900, RatingDeviation: 45,
            Volatility: 0.06, ConservativeRating: 1810, Wins: 40, Losses: 10, MatchesRated: 50,
        });
        made.PlayerRating.push(rFrom._id, rTo._id);

        console.log('--- merging ---');
        const result = await playerService.mergePlayers(String(from._id), String(to._id));
        console.log(JSON.stringify(result, null, 2), '\n');

        // --- the teammate must be untouched ------------------------------
        const teamAfter = await Match.findById(teamMatch._id).lean();
        const ids = teamAfter.Team1Players.map((p) => String(p.Id));
        check(ids.includes(String(to._id)), 'team match: FROM was repointed to TO');
        check(ids.includes(String(mate._id)), 'team match: TEAMMATE was NOT overwritten (the $[] bug)');
        check(!ids.includes(String(from._id)), 'team match: no reference to FROM remains');
        check(teamAfter.Team1Players.length === 2, 'team match: still has 2 players');

        const soloAfter = await Match.findById(soloMatch._id).lean();
        check(String(soloAfter.Team2Players[0].Id) === String(to._id), 'solo match: Team2 repointed');

        const tAfter = await TournamentMatch.findById(tMatch._id).lean();
        const tIds = tAfter.Team1Players.map((p) => String(p.Id));
        check(tIds.includes(String(to._id)) && tIds.includes(String(mate._id)),
            'tournament match: repointed and teammate preserved');

        // --- the collections the old merge ignored entirely ---------------
        check(String((await TournamentEntrant.findById(entrant._id).lean()).PlayerId) === String(to._id),
            'tournament-entrant repointed (old merge ignored this)');
        check(String((await TournamentStanding.findById(standing._id).lean()).PlayerId) === String(to._id),
            'tournament-standing repointed (old merge ignored this)');

        // --- rating clash -------------------------------------------------
        check((await PlayerRating.findById(rFrom._id).lean()) === null,
            'clashing rating on FROM was dropped');
        const survivingRating = await PlayerRating.findById(rTo._id).lean();
        check(survivingRating && survivingRating.Rating === 1900,
            "TO's rating kept its own values (not clobbered)");
        check(result.duplicateRatingsDropped === 1, 'result reports 1 duplicate rating dropped');

        // --- player gone, no dangling refs --------------------------------
        check((await Player.findById(from._id).lean()) === null, 'FROM player deleted');
        check((await Player.findById(to._id).lean()) !== null, 'TO player survives');
        const dangling =
            (await TournamentEntrant.countDocuments({ PlayerId: from._id })) +
            (await TournamentStanding.countDocuments({ PlayerId: from._id })) +
            (await PlayerRating.countDocuments({ PlayerId: from._id })) +
            (await Match.countDocuments({ 'Team1Players.Id': from._id })) +
            (await Match.countDocuments({ 'Team2Players.Id': from._id })) +
            (await TournamentMatch.countDocuments({ 'Team1Players.Id': from._id }));
        check(dangling === 0, `no dangling references to FROM (found ${dangling})`);

        // --- guards --------------------------------------------------------
        let selfMergeRejected = false;
        try { await playerService.mergePlayers(String(to._id), String(to._id)); }
        catch (e) { selfMergeRejected = /into itself/i.test(e.message); }
        check(selfMergeRejected, 'merging a player into itself is rejected');

        let missingRejected = false;
        try { await playerService.mergePlayers(String(new OID()), String(to._id)); }
        catch (e) { missingRejected = /not found/i.test(e.message); }
        check(missingRejected, 'merging a non-existent player is rejected');
    } finally {
        console.log('\n--- cleanup ---');
        const models = { Player, Match, TournamentMatch, TournamentEntrant, TournamentStanding, PlayerRating };
        for (const name of Object.keys(made)) {
            if (!made[name].length) continue;
            const r = await models[name].deleteMany({ _id: { $in: made[name] } });
            console.log(`  ${name}: removed ${r.deletedCount}`);
        }
        const strays = await Player.countDocuments({ Name: new RegExp('^' + TAG) });
        console.log(`  stray test players left: ${strays}`);
        await mongoose.disconnect();
    }

    console.log('');
    if (failures) { console.error(`${failures} check(s) FAILED`); process.exit(1); }
    console.log('All mergePlayers checks passed.');
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
