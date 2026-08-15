// Mirrors MicroServices/ranking-service/models/season-power-rankings.js —
// same collection, populated by that service's `npm run season` (a
// PGR/LumiRank-style iterative power ranking, computed fresh per calendar
// year — a separate system from player-ratings.js's live Glicko-2 rating).
// This copy lets the main API (and therefore the Vue app) read season
// ranking data — see service/season-power-rankings-service.js,
// controller/season-power-rankings.js, routes/season-power-rankings.js.
//
// Identity: a row may represent a player never matched to a Fighters-Edge
// PlayerId — see ranking-service's src/matching/entrant-identity.js.
// PlayerId is null in that case; UnresolvedName/StartggPlayerId are
// populated instead so there's still something to display, just no
// clickable player profile.
var mongoose = require("mongoose");
var Schema = mongoose.Schema;
const ObjectId = Schema.Types.ObjectId;

// Declared as real sub-schemas rather than an inline `type: { ... }` object.
// Written that way, Mongoose resolves the whole thing to Mixed: `type: ObjectId`
// never casts (TournamentId persisted as a string) and `ref` carries no
// metadata, so populate() silently returned null for every event. Sub-schemas
// give both real casting and a working ref.
var SeasonBreakdownEventSchema = new Schema({
  TournamentId: { type: ObjectId, ref: 'Tournaments' },
  Tier: { type: Number },
  TierWeight: { type: Number },
  QualifiedAttendees: { type: Number },
  FieldFactor: { type: Number },
  AvgResultWeight: { type: Number },
  Wins: { type: Number },
  Losses: { type: Number },
  Outplacements: { type: Number },
  CountedResults: { type: Number },
  TotalResults: { type: Number },
  PerformanceScore: { type: Number },
  EventWeight: { type: Number },
  Underperformed: { type: Boolean },
}, { _id: false });

// How a score was computed, recorded by the engine's post-convergence pass so
// the UI can show WHY a player sits where they do — the season score is an
// iterative opponent-strength solve, so the number alone explains nothing.
var SeasonBreakdownSchema = new Schema({
  NeutralScore: { type: Number },
  RawSeasonScore: { type: Number },
  AttendanceFactor: { type: Number },
  TypicalAttendance: { type: Number },
  AttendanceAdjustedScore: { type: Number },
  ConvergedScore: { type: Number },
  FinalScore: { type: Number },
  Events: [SeasonBreakdownEventSchema],
}, { _id: false });

var SeasonPowerRankingSchema = new Schema({
  IdentityKey: { type: String, required: true, index: true },
  PlayerId: { type: ObjectId, ref: 'Players', default: null, index: true },
  StartggPlayerId: { type: Number, default: null },
  UnresolvedName: { type: String, default: null },

  GameId: { type: ObjectId, ref: 'Games', required: true, index: true },
  Season: { type: Number, required: true, index: true },

  Score: { type: Number, required: true },
  Rank: { type: Number, required: true },
  TournamentsAttended: { type: Number, required: true },


  Breakdown: { type: SeasonBreakdownSchema, default: null },

  Iterations: { type: Number },
  Converged: { type: Boolean },
  ComputedAt: { type: Date },
}, {
  timestamps: true,
});

SeasonPowerRankingSchema.index({ IdentityKey: 1, GameId: 1, Season: 1 }, { unique: true });
SeasonPowerRankingSchema.index({ GameId: 1, Season: 1, Rank: 1 });

module.exports = mongoose.model("season-power-rankings", SeasonPowerRankingSchema);
