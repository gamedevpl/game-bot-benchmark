/*
 * wasm_match.c -- Zero-asset headless WebAssembly match harness for OpenSWOS.
 *
 * Part of Game Bot Benchmark (https://github.com/gamedevpl/game-bot-benchmark).
 * Built against OpenSWOS (GNU GPL v3.0 or later; see LICENSE-OpenSWOS-GPL-3.0.txt).
 *
 * This harness compiles the real OpenSWOS 50 Hz match simulation engine
 * (ball physics, possession, player movement, headers, tackles, fouls,
 * goalkeepers, referee, camera, match clock & game states) to WebAssembly
 * WITHOUT any original SWOS graphics, audio, or team database files.
 *
 * All visual rendering (Canvas 2D) and sound synthesis (Web Audio API)
 * happen in original JavaScript using the live per-frame simulation state
 * and SFX/event masks exported by this module.
 */

#include <stdint.h>
#include <stddef.h>
#include <string.h>

#include "swos_platform.h"
#include "swos_types.h"
#include "game_types.h"
#include "display.h"
#include "dos_sound.h"
#include "game_loop.h"
#include "match_step.h"
#include "tactics_data.h"

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define SWOS_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define SWOS_EXPORT
#endif

/* ====================================================================
 * 1. Simulation globals & externs from OpenSWOS match core
 * ==================================================================== */

extern Sprite _ballSprite;
extern Sprite _ballShadowSprite;
extern Sprite _refereeSprite;
extern Sprite _goal1TopSprite;
extern Sprite _goal2BottomSprite;
extern Sprite **_allSpritesArray;
extern Sprite *_sortedSprites[];
extern Sprite **_team1SpritesTable;
extern Sprite **_team2SpritesTable;
extern uint16_t _numSpritesToRender;

extern TeamGeneralInfo _topTeamData;
extern TeamGeneralInfo _bottomTeamData;
extern TeamGame _topTeamSaved;
extern TeamGame _bottomTeamSaved;
extern TeamGame _topTeamInGame;
extern TeamGame _bottomTeamInGame;
extern TeamGame *_topTeamPtr;
extern TeamGame *_bottomTeamPtr;
extern TeamStatisticsData _team1StatsData;
extern TeamStatisticsData _team2StatsData;

extern FixedPoint _cameraX;
extern FixedPoint _cameraY;
extern int16_t _oldCameraX;
extern int16_t _oldCameraY;
extern uint16_t _cameraCoordinatesValid;
extern int16_t _cameraXMod320;

extern uint16_t _gameState;
extern uint16_t _gameStatePl;
extern uint16_t _halfNumber;
extern uint8_t  _gameTime[];
extern uint16_t _timeDelta;
extern uint16_t _gameLengthInGame;
extern uint16_t _pitchNumberAndType;
extern uint16_t _teamPlayingUp;
extern uint16_t _teamStarting;
extern uint16_t _pl1Tactics;
extern uint16_t _pl2Tactics;
extern uint16_t _topTeamPlayerNo;
extern uint16_t _bottomTeamPlayerNo;
extern uint16_t _topTeamCoachNo;
extern uint16_t _bottomTeamCoachNo;
extern uint16_t _pl1Coach;
extern uint16_t _pl2Coach;
extern uint16_t _team1Computer;
extern uint16_t _team2Computer;
extern uint16_t _playGame;
extern uint16_t _trainingGame;
extern uint16_t _playingPenalties;
extern uint16_t _secondLeg;
extern uint16_t _paused;
extern uint16_t _showingUserStats;
extern uint16_t _showStats;
extern int16_t  _statsTimer;
extern uint16_t _lastFrameTicks;
extern uint16_t _overlayActiveFlag;
extern uint16_t _isGoalAttempt;
extern uint16_t _ballInGoalkeeperArea;
extern int16_t  _strikeDestX;
extern TeamGeneralInfo *_lastTeamPlayed;
extern uint16_t _throwInDeadVar;
extern uint16_t _showFansCounter;
extern uint16_t _goalScored;
extern uint16_t _lastTeamScoredNumber;
extern Sprite  *_lastPlayerScored;
extern uint16_t _statsTeam1Goals;
extern uint16_t _statsTeam2Goals;
extern uint16_t _frameCount;
extern volatile uint16_t _currentTick;
extern volatile uint16_t _currentGameTick;
extern uint16_t _lastGameTick;
extern uint16_t _goIntoHighlightsLoop;
extern uint16_t _replayState;
extern uint16_t _inSubstitutesMenu;
extern uint16_t _bench1Called;
extern uint16_t _bench2Called;
extern uint16_t _fireBlocked;

extern char     _goalBase[];
extern uint8_t *_goalBasePtr;
extern uint8_t *_nextGoalPtr;
extern uint8_t *_currentHilPtr;
extern uint8_t  _kRandomTable[];
extern uint8_t  _seed;
extern uint8_t  _randXorIndex;
extern uint8_t  _randXorKey;
extern uint8_t  _savedRandState[];
extern uint8_t *_savedRandStatePtr;

extern int32_t _gFrameStepInput;

extern void InitGameRestoreTeams(void);
extern void ApplyGameStyle(void);
extern void InitTeamsData(void);
extern void StartingMatch(void);
extern void PrepareForInitialKick(void);
extern void StatisticsOff(void);
extern uint16_t Rand(void);

/* ====================================================================
 * 2. Globals required by OpenSWOS match core (normally in UI/menu/platform)
 * ==================================================================== */

static volatile struct Custom s_dummyCustom;
volatile struct Custom *_custom = &s_dummyCustom;

int _gDosGameplay = 1;
int _gDosView = 1;
int _dos_view_width = 320;
int _dos_view_height = 200;
int _gArcadeMode = 0;

uint16_t _randomSeed = 0x1234;
uint8_t  _seed2 = 0x34;
uint8_t  _randXorIndex2 = 0x12;
uint8_t  _randXorKey2 = 0;
uint16_t _gameLength = 0;
uint16_t _gameType = 0;
uint16_t _isCareer = 0;
uint16_t _allPlayerTeamsEqual = 0;
uint16_t _newBalance = 0;
uint16_t _quitToDos = 0;
volatile uint16_t _panicReasonCode = 0;
uint16_t _autoReplays = 0;
uint16_t _autoSaveHighlights = 0;
uint16_t _menuMusic = 0;
uint16_t _selTeamNumber = 0;
uint16_t _selTeamSelectedPlayerPosition = 0;
uint16_t _currentTeamSelectedPlayerPosition = 0;
uint8_t  _aiInjurySubsTeam1Allowed = 0;
uint8_t  _aiInjurySubsTeam2Allowed = 0;
int      _replayFixedRandom = 0;
uint8_t *_rplBufferPtr = NULL;
uint32_t _rplStreamBytes = 0;
uint8_t *_dosHilScenesPtr = NULL;
uint32_t _dosHilSceneBytes = 0;
int32_t  g_contestLogOn = 0;

uint8_t  _cGetPlayerAtIndexFileIdx = 0;
uint8_t  _careerTeam[2048];
uint8_t  _currentTeam[2048];
uint8_t  _stadiumMenu[2048];

TeamTactics _teamTacticsUSERA;
TeamTactics _teamTacticsUSERB;
TeamTactics _teamTacticsUSERC;
TeamTactics _teamTacticsUSERD;
TeamTactics _teamTacticsUSERE;
TeamTactics _teamTacticsUSERF;

uint16_t _blackPalette[256];
uint16_t _dryPalette[256];
uint16_t _frozenPalette[256];
uint16_t _hardPalette[256];
uint16_t _muddyPalette[256];
uint16_t _normalPalette[256];
uint16_t _panicPalette[256];
uint16_t _softPalette[256];
uint16_t _wetPalette[256];

char _aArcadeMatchName[] = "ARCADE";
char _aBank[] = "BANK";
char _aFriendly_1[] = "FRIENDLY";
char _aPound[] = "$";
char _aTraining[] = "TRAINING";

/* ====================================================================
 * 3. Per-frame SFX and semantic event capture bitmasks
 * ==================================================================== */

enum {
    SFX_KICK           = 1u << 0,
    SFX_PASS           = 1u << 1,
    SFX_BOUNCE         = 1u << 2,
    SFX_WHISTLE        = 1u << 3,
    SFX_FOUL_WHISTLE   = 1u << 4,
    SFX_END_WHISTLE    = 1u << 5,
    SFX_GOAL_CROWD     = 1u << 6,
    SFX_MISS_CROWD     = 1u << 7,
    SFX_WOODWORK       = 1u << 8,
    SFX_KEEPER_SAVE    = 1u << 9,
    SFX_TACKLE         = 1u << 10,
    SFX_HEADER         = 1u << 11,
    SFX_CROWD_SWELL    = 1u << 12
};

enum {
    EV_GOAL            = 1u << 0,
    EV_OWN_GOAL        = 1u << 1,
    EV_WOODWORK        = 1u << 2,
    EV_NEAR_MISS       = 1u << 3,
    EV_KEEPER_SAVED    = 1u << 4,
    EV_KEEPER_CLAIMED  = 1u << 5,
    EV_FOUL            = 1u << 6,
    EV_GOOD_TACKLE     = 1u << 7,
    EV_CORNER          = 1u << 8,
    EV_THROW_IN        = 1u << 9,
    EV_YELLOW_CARD     = 1u << 10,
    EV_RED_CARD        = 1u << 11,
    EV_PENALTY         = 1u << 12,
    EV_HALFTIME        = 1u << 13,
    EV_FULLTIME        = 1u << 14
};

static uint32_t s_sfxMask = 0;
static uint32_t s_eventMask = 0;
static int32_t  s_frame = 0;
static int32_t  s_lastGoalTeam = 0;
static int32_t  s_lastGoalSlot = -1;
static int32_t  s_panicked = 0;

void Audio_DosEvent(uint8_t ev, uint16_t arg)
{
    (void)arg;
    switch (ev) {
    case DOS_EV_KICK:           s_sfxMask |= SFX_KICK; break;
    case DOS_EV_PASS:           s_sfxMask |= SFX_PASS; break;
    case DOS_EV_BOUNCE:         s_sfxMask |= SFX_BOUNCE; break;
    case DOS_EV_HEADER:         s_sfxMask |= SFX_HEADER | SFX_KICK; break;
    case DOS_EV_WHISTLE:        s_sfxMask |= SFX_WHISTLE; break;
    case DOS_EV_FOUL_WHISTLE:   s_sfxMask |= SFX_FOUL_WHISTLE; break;
    case DOS_EV_END_WHISTLE:    s_sfxMask |= SFX_END_WHISTLE; break;
    case DOS_EV_GOAL_CROWD:     s_sfxMask |= SFX_GOAL_CROWD; break;
    case DOS_EV_MISS_CROWD:     s_sfxMask |= SFX_MISS_CROWD; break;
    case DOS_EV_WOODWORK:       s_sfxMask |= SFX_WOODWORK; s_eventMask |= EV_WOODWORK; break;
    case DOS_EV_GOAL:           s_sfxMask |= SFX_GOAL_CROWD; s_eventMask |= EV_GOAL; break;
    case DOS_EV_OWN_GOAL:       s_sfxMask |= SFX_GOAL_CROWD; s_eventMask |= EV_OWN_GOAL; break;
    case DOS_EV_NEAR_MISS:      s_sfxMask |= SFX_MISS_CROWD; s_eventMask |= EV_NEAR_MISS; break;
    case DOS_EV_KEEPER_SAVED:   s_sfxMask |= SFX_KEEPER_SAVE; s_eventMask |= EV_KEEPER_SAVED; break;
    case DOS_EV_KEEPER_CLAIMED: s_sfxMask |= SFX_KEEPER_SAVE; s_eventMask |= EV_KEEPER_CLAIMED; break;
    case DOS_EV_FOUL:           s_sfxMask |= SFX_FOUL_WHISTLE; s_eventMask |= EV_FOUL; break;
    case DOS_EV_GOOD_TACKLE:    s_sfxMask |= SFX_TACKLE; s_eventMask |= EV_GOOD_TACKLE; break;
    case DOS_EV_CORNER:         s_eventMask |= EV_CORNER; break;
    case DOS_EV_THROW_IN:       s_eventMask |= EV_THROW_IN; break;
    case DOS_EV_YELLOW_CARD:    s_eventMask |= EV_YELLOW_CARD; break;
    case DOS_EV_RED_CARD:       s_eventMask |= EV_RED_CARD; break;
    case DOS_EV_PENALTY:        s_eventMask |= EV_PENALTY; break;
    case DOS_EV_GAME_OVER:      s_eventMask |= EV_FULLTIME; break;
    default: break;
    }
}

void PlayKickSample(void)               { s_sfxMask |= SFX_KICK; }
void PlayGoodPassSample(void)           { s_sfxMask |= SFX_PASS; }
void PlaySfxSample16(void)              { s_sfxMask |= SFX_BOUNCE; }
void PlayGoalKickOffSample(void)        { s_sfxMask |= SFX_GOAL_CROWD; }
void PlayGoalReplayBottomSample(void)   { s_sfxMask |= SFX_GOAL_CROWD; }
void PlayMissGoalSample(void)           { s_sfxMask |= SFX_MISS_CROWD; }
void PlayFoulWhistleSample(void)        { s_sfxMask |= SFX_FOUL_WHISTLE; }
void PlayEndGameWhistleSample(void)     { s_sfxMask |= SFX_END_WHISTLE; }
void PlayGameStateWhistleSample(void)   { s_sfxMask |= SFX_WHISTLE; }
void PlayRefereeWhistleSample(void)     { s_sfxMask |= SFX_WHISTLE; }
void PlayPenaltySample(void)            { s_sfxMask |= SFX_CROWD_SWELL; }
void PlaySample1IfNotTraining(void)     { s_sfxMask |= SFX_CROWD_SWELL; }
void PlaySample3IfNotTraining(void)     { s_sfxMask |= SFX_WOODWORK; }

/* ====================================================================
 * 4. Simulation-relevant OpenSWOS hooks (headless, asset-free)
 * ==================================================================== */

void InitDisplaySprites(void)
{
    uint16_t count = 0;
    Sprite **dst = _sortedSprites;
    Sprite **src = _allSpritesArray;
    for (;;) {
        Sprite *spr = *src++;
        if ((uintptr_t)spr == (uintptr_t)-1)
            break;
        if (spr->visible == 0)
            continue;
        *dst++ = spr;
        count++;
        if (count >= 120)
            break;
    }
    _numSpritesToRender = count;
}

/*
 * Critical simulation side effect from sprites.c:
 * UpdateControlledPlayer skips players whose `onScreen` flag is 0.
 * Compute exact DOS 336x200 simulation cull bounds using standard 16x16
 * player/ball bounding box centered at (8, 8).
 */
void DrawSprites(void)
{
    uint16_t n = _numSpritesToRender;
    int16_t camX = _cameraX.s.i;
    int16_t camY = _cameraY.s.i;
    int16_t viewH = (int16_t)_sim_view_height;

    for (uint16_t i = 0; i < n; i++) {
        Sprite *s = _sortedSprites[i];
        if (!s || s->imageIndex < 0)
            continue;
        int16_t d1 = (int16_t)(s->x.s.i - 8 - camX);
        int16_t d2 = (int16_t)(s->y.s.i - 8 - camY - s->z.s.i);
        s->onScreen = (int16_t)!(d1 >= 336 || d2 >= viewH || d1 <= -16 || d2 <= -16);
    }
}

/*
 * Faithful headless SetCameraCoordinates matching display.c pan clamp [0, 0x2A0 - 336].
 */
void SetCameraCoordinates(int16_t targetX, int16_t targetY)
{
    int16_t panRange = (int16_t)(0x2A0 - 336);
    if (targetX < 0) targetX = 0;
    else if (targetX > panRange) targetX = panRange;
    if (targetY < 0) targetY = 0;
    else if (targetY > 698) targetY = 698;
    _cameraX.s.i = targetX;
    _cameraY.s.i = targetY;
    _cameraXMod320 = (int16_t)(targetX % 336);
    _oldCameraX = targetX;
    _oldCameraY = targetY;
    _cameraCoordinatesValid = 1;
}

void ThrowInDeadProc(void)
{
    _throwInDeadVar = 1;
}

void DrawAnimatedPatterns(void)
{
    if (_showFansCounter > 0) {
        _showFansCounter--;
        /* Match OpenSWOS's occasional RNG draw during crowd animation */
        (void)Rand();
    }
}

void UpdateAndDrawStatistics(void)
{
    /* Real OpenSWOS possession & shot-attempt tracking (from statistics.c) */
    if (!_playingPenalties && _gameStatePl == ST_GAME_IN_PROGRESS) {
        TeamGeneralInfo *team = _lastTeamPlayed;
        if (team == &_topTeamData || team == &_bottomTeamData) {
            team->teamStatsPtr->ballPossession++;
        }

        if (_isGoalAttempt) {
            TeamGeneralInfo *att = &_topTeamData;
            int32_t dy = _ballSprite.deltaY.raw;
            if (_ballSprite.y.s.i >= 449) {
                att = &_bottomTeamData;
                dy = -dy;
            }
            if (att == _lastTeamPlayed || dy >= 0) {
                _isGoalAttempt = 0;
            }
        } else if (_ballInGoalkeeperArea) {
            TeamGeneralInfo *att = &_topTeamData;
            int32_t dy = _ballSprite.deltaY.raw;
            if (_ballSprite.y.s.i <= 449) {
                att = &_bottomTeamData;
                dy = -dy;
            }
            if (dy > 0 && att == _lastTeamPlayed && att->playerHasBall == 0
                && _strikeDestX >= 240 && _strikeDestX <= 431) {
                TeamStatisticsData *st = (_ballSprite.y.s.i > 449)
                    ? _topTeamData.teamStatsPtr
                    : _bottomTeamData.teamStatsPtr;
                if (_strikeDestX >= 303 && _strikeDestX <= 367) {
                    st->onTarget++;
                }
                st->goalAttempts++;
                _isGoalAttempt = 1;
            }
        }
    } else if (!_playingPenalties) {
        _isGoalAttempt = 0;
    }

    if (_showStats) {
        _showStats = 0;
        _showingUserStats = 0;
    }
    if (_statsTimer != 0) {
        if (_statsTimer < 0) {
            StatisticsOff();
        } else if (_statsTimer == 32000) {
            /* Short 2-second halftime stats pause instead of 10-minute wait */
            _statsTimer = 100;
        } else {
            _statsTimer -= (int16_t)_lastFrameTicks;
            if (_statsTimer <= 0) {
                StatisticsOff();
            }
        }
    }
}

void ModMatch_Event(int32_t kind, int32_t team, int32_t player, int32_t arg)
{
    (void)arg;
    if (kind == 0 || kind == 1 || kind == 2) {
        s_eventMask |= (kind == 1) ? EV_OWN_GOAL : EV_GOAL;
        s_sfxMask |= SFX_GOAL_CROWD;
        s_lastGoalTeam = team;
        s_lastGoalSlot = player;
    } else if (kind == 10) {
        s_eventMask |= EV_HALFTIME;
    }
}

int32_t ModMatch_PlayerIndex(const Sprite *s)
{
    if (!s) return -1;
    for (int i = 0; i < 11; i++) {
        if (_team1SpritesTable[i] == s) return i;
        if (_team2SpritesTable[i] == s) return i;
    }
    return s->playerOrdinal > 0 ? (s->playerOrdinal - 1) : -1;
}

int32_t ModMatch_WasHeader(const Sprite *s)
{
    if (!s) return 0;
    return (s->playerState == PL_STATIC_HEADING || s->playerState == PL_JUMP_HEADING) ? 1 : 0;
}

/* Skills are populated directly in _topTeamSaved / _bottomTeamSaved by swos_init(). */
void ApplyTeamTactics(TeamGame *teamGame) { (void)teamGame; }

/* ====================================================================
 * 5. Clean no-op stubs for UI / blitter / audio-backend / mods / netplay
 * ==================================================================== */

void PanicHaltLoop(void) { s_panicked = 1; }

int32_t Arcade_DrawAttractOverlay(void) { return 0; }
void Arcade_GoalScored(void) {}
void Arcade_MatchTick(void) {}
void AudioFadeCrowdDownThenPulseMusic(void) {}
void BenchCheckControls(void) {}
void BlitSpritePlanar_Long_StridedDest(int32_t a) { (void)a; }
void BlitSpritePlanar_Word_StridedDest(int32_t a) { (void)a; }
void BlitterCopyPanelToScreen(void) {}
int  CareerAutopilot_Active(void) { return 0; }
void Career_UpdateSinglePlayerPostMatchStats(int32_t a) { (void)a; }
void ClearAudioActiveFlag(void) {}
void ClearFrontbuffers(void) {}
int32_t ComputeOldPlayerSkillForViewResult(int32_t a, int32_t b) { (void)a;(void)b; return 0; }
void ContestLog_Down(int32_t a, int32_t b, int32_t c) { (void)a;(void)b;(void)c; }
void ContestLog_NoRoll(int32_t a, int32_t b, int32_t c) { (void)a;(void)b;(void)c; }
void ContestLog_Roll(int32_t a, int32_t b, int32_t c, int32_t d, int32_t e, int32_t f, int32_t g) { (void)a;(void)b;(void)c;(void)d;(void)e;(void)f;(void)g; }
void ContestLog_Tackle(int32_t a, int32_t b) { (void)a;(void)b; }
void ContestLog_Trap(int32_t a, int32_t b) { (void)a;(void)b; }
void ContestLog_TrapBefore(void) {}
void ContestLog_Turn(int32_t a, int32_t b, int32_t c, int32_t d) { (void)a;(void)b;(void)c;(void)d; }
void ConvertColorsAndTextSprites(TeamGame *a, TeamGame *b) { (void)a; (void)b; }
void CopySprite(uint16_t a, uint16_t b, int16_t c, int16_t d) { (void)a;(void)b;(void)c;(void)d; }
void CopyTeamsAndHeader(void) {}
void CrowdResetMatchState(void) {}
void DoubleBufferSwapSequence(void) {}
void DrawBenchAndSubsMenu(void) {}
void DrawChunkyPitch(void) {}
void DrawMenu(void) {}
void DrawReplayFrame(void) {}
void EnsureSfxLoadedAndStart(void) {}
int  EscConfirm_Ask(void) { return 0; }
int  EscConfirm_Wanted(void) { return 0; }
int16_t Face3_FrameOffset(const Sprite *s) { (void)s; return 0; }
void FadeAndSaveHighlightScene(void) {}
void FadeOutAndIn(void) {}
void FadeOutToBlack(void) {}
void FixupAndColorPitchFile(void) {}
int32_t GetAveragePlayerPrice(int32_t a) { (void)a; return 0; }
uint16_t GetAveragePlayerPriceInSelectedTeams(void) { return 0; }
int32_t GetKey(void) { return 0; }
uint32_t GetNumberOfAvailablePlayers(void *a, int16_t b, uint16_t c) { (void)a;(void)b;(void)c; return 11; }
uint8_t *GetPlayer(uint16_t a, uint16_t b) { (void)a;(void)b; return NULL; }
uint8_t *GetPlayerAtIndex(uint16_t a, uint16_t b) { (void)a;(void)b; return NULL; }
uint8_t *GetPlayerInfoBreakPosition(void *a, uint16_t b, uint16_t *c, uint16_t *d) { (void)a;(void)b; if(c)*c=0; if(d)*d=0; return NULL; }
void HWSprite_LoadFromSpriteGraphics(uint16_t a) { (void)a; }
void HandleInstantReplayStateSwitch(void) {}
void InitAdvertisements(void) {}
void InitInGameTeams_PlayerControlled(void *a, void *b, uint16_t c) { (void)a;(void)b;(void)c; }
void InitMenuMusic(void) {}
void InitPlayerRemapTableForTeam(int32_t a, int32_t b) { (void)a;(void)b; }
void Int2Ascii(uint16_t v, uint8_t *dst) {
    if (!dst) return;
    int i = 0;
    char tmp[8];
    if (v == 0) { dst[0] = '0'; dst[1] = 0; return; }
    while (v > 0 && i < 7) { tmp[i++] = (char)('0' + (v % 10)); v /= 10; }
    for (int j = 0; j < i; j++) dst[j] = (uint8_t)tmp[i - 1 - j];
    dst[i] = 0;
}
uint16_t IsPlayerInjured(void *a, int16_t b) { (void)a;(void)b; return 0; }
void JagGfx_PitchApplied(void) {}
void LeaguePhase_GameStarting(int32_t a, int32_t b) { (void)a;(void)b; }
void LoadPitchMap(uint16_t a) { (void)a; }
void LoadSfxResources(void) {}
void ManageAdvertisements(void) {}
void MarkPlayer(void) {}
void MatchSim_LogSkillRoll(void) {}
void MenuMouse_InMatch(void) {}
void ModEntries_AfterMatch(void) {}
void ModHooks_PitchDrawn(void) {}
int32_t ModMatch_Active(void) { return 0; }
void ModMatch_Ended(void) {}
void ModMatch_Frame(void) {}
void ModMatch_Header(int32_t a) { (void)a; }
int32_t ModMatch_HideClock(void) { return 0; }
void ModMatch_InitialKick(void) {}
void ModMatch_KickOff(void) {}
int32_t ModMatch_KickOffTeam(void) { return 0; }
int32_t ModMatch_ManualKeeper(int32_t a) { (void)a; return 0; }
const char *ModMatch_Name(void) { return ""; }
int32_t ModMatch_NoInjuries(void) { return 1; }
int32_t ModMatch_NoTackles(void) { return 0; }
void ModMatch_PlayersEntered(void) {}
int32_t ModMatch_QuickRestarts(void) { return 0; }
int32_t ModMatch_SetupPlayers(int32_t a, int32_t b) { (void)a;(void)b; return 0; }
void ModMatch_ShootoutKick(void) {}
int32_t ModMatch_ShootoutSlot(int32_t a, int32_t b) { (void)a;(void)b; return 0; }
void ModMatch_Sides(void) {}
int32_t ModMatch_SkipReplayMenu(void) { return 1; }
int32_t ModMatch_SkipStadium(void) { return 1; }
int32_t ModMatch_StraightReds(void) { return 0; }
void ModMatch_TieRules(void) {}
int32_t NetplayMatch_Enabled(void) { return 0; }
int32_t NetplayMatch_Frame(void) { return 0; }
int32_t NetplayMatch_IsLive(void) { return 0; }
int32_t NetplayMatch_LiveOutcome(int32_t a) { (void)a; return 0; }
const uint16_t *NetplaySetup_TakeCrowd(uint16_t a) { (void)a; return NULL; }
void NetplaySetup_TakeTieRules(void) {}
void Pitch_ApplyCrowdLayout(const uint16_t *a) { (void)a; }
void Platform_KeepFrameFresh(void) {}
uint64_t Platform_NowMs(void) { return (uint64_t)s_frame * 20u; }
int32_t Platform_VBlank(void) { return 0; }
void Platform_ViewChanged(void) {}
void PlayEnqueuedSamples(void) {}
void PlayPenalty(void) {}
void PrepareMenuBackground(void) {}
void ProcessSpriteBlitQueue(void) {}
void ReplayExitMenuAfterFriendly(void) {}
void ReplayRec_CaptureSprites(void) {}
void ReplayRec_FrameBegin(void) {}
void ReplayRec_FrameEnd(void) {}
void ReplayRec_MatchEnd(void) {}
void ReplayRec_MatchStart(void) {}
int32_t ReplayTest_Armed(void) { return 0; }
void ReplayTest_FrameEnd(void) {}
void ReplayTest_FrameStart(void) {}
int32_t ReplayTest_Running(void) { return 0; }
void ReplayTest_SetupPlayers(int32_t a, int32_t b) { (void)a;(void)b; }
void ReplayUpdateCameraAndSwapBuffers(int32_t a, int32_t b) { (void)a;(void)b; }
void ReplayV2_ApplyRecordedSimView(void) {}
int32_t ReplayV2_HasAudio(void) { return 0; }
int32_t ReplayV2_Loaded(void) { return 0; }
void ReplayV2_StartScene(void) {}
void ReplayV2_UseRecordedView(void) {}
void Replay_ResetBallCamera(void) {}
void ResetAnimatedPatternsForBothTeams(void) {}
void RestoreCameraPosition(void) {}
void RestoreHighlightPointers(void) {}
int32_t Rollback_Enabled(void) { return 0; }
void SaveCoordinatesForHighlights(int16_t a, uint16_t b, uint16_t c) { (void)a;(void)b;(void)c; }
void SaveHighlightScene(void) {}
void SaveHighlightsPointers(void) {}
void SetCurrentPlayerName(void) {}
void SetHilFileHeader(void) {}
void SetInGameTeamsFirstKits(int32_t a, int32_t b) { (void)a;(void)b; }
void SetInGameTeamsPrimaryColors(int32_t a, int32_t b) { (void)a;(void)b; }
void SetPitchTypeAndNumber(void) {}
void SetTeamSecondaryColors(int32_t a, int32_t b, int32_t c, int32_t d, int32_t e, int32_t f) { (void)a;(void)b;(void)c;(void)d;(void)e;(void)f; }
int32_t ShirtNumber_Sprite(int32_t a) { (void)a; return -1; }
int32_t ShouldApplyRandomPlayerStatusAfterSim(void) { return 0; }
int32_t ShouldSetupPlayers(void) { return 0; }
void ShowMatchSequence(void) {}
void ShowMenu(int32_t a) { (void)a; }
int32_t ShowPlayMatchMenu(int32_t a, int32_t b, int32_t c, int32_t d, int32_t e, int32_t f, int32_t g) { (void)a;(void)b;(void)c;(void)d;(void)e;(void)f;(void)g; return 0; }
void SpinBig_S_Sprite(void) {}
int  Sprite_AnimVisible(const Sprite *s) { (void)s; return 0; }
int32_t SrpResim_Armed(void) { return 0; }
void StopAudioAndClearFlags(void) {}
void StopMusic(void) {}
void SwapBuffersAndCameraViewState(void) {}
void TeamColors_MatchArtEnd(void) {}
uint16_t Text2Sprite(uint16_t a, uint16_t b, uint16_t c, uint8_t *d, uint8_t *e, uint16_t f, uint16_t *g)
{ (void)a;(void)b;(void)c;(void)d;(void)e;(void)f; if(g)*g=0; return 0; }
void TryPlayMusic(void) {}
void TurnCrowdChantsOff(void) {}
void TurnCrowdChantsOn(void) {}
void Uniform_Clear(void) {}
int32_t Uniform_Kits(int32_t a, int32_t b, int32_t c, int32_t d) { (void)a;(void)b;(void)c;(void)d; return 0; }
void UpdateControlledPlayerNumbers(void) {}
void UpdateCornerFlagSprite(void) {}
void UpdatePlanePtrsAndBlitParams(void) {}

/* ====================================================================
 * 6. Synthetic original squad builder (4-4-2, zero copyrighted data)
 * ==================================================================== */

static int8_t clamp_skill(int v)
{
    if (v < 1) return 1;
    if (v > 7) return 7;
    return (int8_t)v;
}

static void populate_synthetic_team(TeamGame *tg, const char *teamName, int baseSkill)
{
    /* Standard 4-4-2 positions: GK, RB, LB, CB, CB, RW, CM, CM, LW, CF, CF */
    static const int8_t kPos[16] = {
        0, 1, 2, 3, 3, 4, 6, 6, 5, 7, 7,
        0, 3, 6, 7, 7
    };
    static const char *kNames[16] = {
        "PLAYER 1", "PLAYER 2", "PLAYER 3", "PLAYER 4", "PLAYER 5",
        "PLAYER 6", "PLAYER 7", "PLAYER 8", "PLAYER 9", "PLAYER 10", "PLAYER 11",
        "SUB 12", "SUB 13", "SUB 14", "SUB 15", "SUB 16"
    };

    memset(tg, 0, sizeof(*tg));
    strncpy((char *)tg->teamName, teamName, 16);

    for (int i = 0; i < 16; i++) {
        PlayerInfo *p = &tg->players[i];
        int pos = kPos[i];
        p->playerIndex = (int8_t)i;
        p->shirtNumber = (int8_t)(i + 1);
        p->position    = (int8_t)pos;
        p->face        = (int8_t)(i % 3);
        strncpy((char *)p->shortName, kNames[i], 14);
        strncpy((char *)p->fullName,  kNames[i], 22);

        int pas = baseSkill, sht = baseSkill, hed = baseSkill;
        int tac = baseSkill, ctl = baseSkill, spd = baseSkill, fin = baseSkill;

        if (pos == 0) {
            /* Goalkeeper */
            p->goalieSkill = clamp_skill(baseSkill);
            pas = clamp_skill(baseSkill - 1);
        } else if (pos == 1 || pos == 2 || pos == 3) {
            /* Defenders */
            tac = clamp_skill(baseSkill + 1);
            hed = clamp_skill(baseSkill + 1);
            fin = clamp_skill(baseSkill - 1);
        } else if (pos == 4 || pos == 5) {
            /* Wingers */
            spd = clamp_skill(baseSkill + 1);
            ctl = clamp_skill(baseSkill + 1);
        } else if (pos == 6) {
            /* Central midfield */
            pas = clamp_skill(baseSkill + 1);
            ctl = clamp_skill(baseSkill + 1);
        } else {
            /* Strikers */
            sht = clamp_skill(baseSkill + 1);
            fin = clamp_skill(baseSkill + 1);
            spd = clamp_skill(baseSkill + 1);
        }

        p->passing     = clamp_skill(pas);
        p->shooting    = clamp_skill(sht);
        p->heading     = clamp_skill(hed);
        p->tackling    = clamp_skill(tac);
        p->ballControl = clamp_skill(ctl);
        p->speed       = clamp_skill(spd);
        p->finishing   = clamp_skill(fin);
    }
}

static void seed_prngs(uint32_t seed)
{
    _seed = (uint8_t)(seed & 0xFFu);
    _randXorIndex = (uint8_t)((seed >> 8) & 0xFFu);
    _randXorKey = _kRandomTable[_randXorIndex];

    _seed2 = (uint8_t)((seed >> 4) & 0xFFu);
    _randXorIndex2 = (uint8_t)((seed >> 12) & 0xFFu);
    _randXorKey2 = _kRandomTable[_randXorIndex2];

    _randomSeed = (uint16_t)(seed & 0xFFFFu);
    _savedRandStatePtr = _savedRandState;
}

/* ====================================================================
 * 7. Flat exported state buffer (read directly from WASM heap by JS)
 * ==================================================================== */

/*
 * Header layout (48 int32_t words) + 22 players * 12 int32_t words = 312 int32_t words.
 * Players 0..10  = Player 1's squad (always team of playerNumber == 1)
 * Players 11..21 = Player 2's squad (always team of playerNumber == 2)
 */
#define STATE_HEADER_INTS 48
#define STATE_PLAYER_INTS 12
#define STATE_TOTAL_INTS  (STATE_HEADER_INTS + 22 * STATE_PLAYER_INTS)

static int32_t s_state[STATE_TOTAL_INTS];

static TeamGeneralInfo *team_of_player(int32_t pnum)
{
    if (_topTeamData.playerNumber == pnum)    return &_topTeamData;
    if (_bottomTeamData.playerNumber == pnum) return &_bottomTeamData;
    return (pnum == 1) ? &_topTeamData : &_bottomTeamData;
}

static int32_t goals_of_team(const TeamGeneralInfo *t)
{
    return (t->teamNumber == 1) ? (int32_t)_statsTeam1Goals : (int32_t)_statsTeam2Goals;
}

static int32_t controlled_idx(const TeamGeneralInfo *t)
{
    if (!t || !t->spritesTable || !t->controlledPlayer) return -1;
    for (int i = 0; i < 11; i++) {
        if (t->spritesTable[i] == t->controlledPlayer) return i;
    }
    return -1;
}

static void export_state(void)
{
    TeamGeneralInfo *t1 = team_of_player(1);
    TeamGeneralInfo *t2 = team_of_player(2);
    int32_t minute = (int32_t)_gameTime[1] * 100 + (int32_t)_gameTime[2] * 10 + (int32_t)_gameTime[3];

    s_state[0]  = s_frame;
    s_state[1]  = (int32_t)_gameState;
    s_state[2]  = (int32_t)_gameStatePl;
    s_state[3]  = (int32_t)_halfNumber;
    s_state[4]  = minute;
    s_state[5]  = goals_of_team(t1);
    s_state[6]  = goals_of_team(t2);
    s_state[7]  = (int32_t)_cameraX.s.i;
    s_state[8]  = (int32_t)_cameraY.s.i;
    s_state[9]  = (int32_t)_ballSprite.x.s.i;
    s_state[10] = (int32_t)_ballSprite.y.s.i;
    s_state[11] = (int32_t)_ballSprite.z.s.i;
    s_state[12] = (int32_t)_ballSprite.deltaX.raw;
    s_state[13] = (int32_t)_ballSprite.deltaY.raw;
    s_state[14] = (int32_t)_ballSprite.deltaZ.raw;
    s_state[15] = (int32_t)_ballSprite.speed;
    s_state[16] = (t1 == &_bottomTeamData) ? 1 : 0;   /* p1_attacking_up */
    s_state[17] = (int32_t)t1->teamNumber;
    s_state[18] = (int32_t)t2->teamNumber;
    s_state[19] = controlled_idx(t1);
    s_state[20] = controlled_idx(t2);
    s_state[21] = t1->playerHasBall ? 1 : 0;
    s_state[22] = t2->playerHasBall ? 1 : 0;
    s_state[23] = (int32_t)s_sfxMask;
    s_state[24] = (int32_t)s_eventMask;
    s_state[25] = s_lastGoalTeam;
    s_state[26] = s_lastGoalSlot;
    s_state[27] = (int32_t)_goalScored;
    s_state[28] = (int32_t)_playGame;
    s_state[29] = (int32_t)_showFansCounter;
    s_state[30] = (int32_t)_refereeSprite.x.s.i;
    s_state[31] = (int32_t)_refereeSprite.y.s.i;
    s_state[32] = (int32_t)_refereeSprite.direction;
    s_state[33] = (int32_t)_refereeSprite.visible;
    s_state[34] = (int32_t)t1->teamStatsPtr->ballPossession;
    s_state[35] = (int32_t)t2->teamStatsPtr->ballPossession;
    s_state[36] = (int32_t)t1->teamStatsPtr->goalAttempts;
    s_state[37] = (int32_t)t2->teamStatsPtr->goalAttempts;
    s_state[38] = (int32_t)t1->teamStatsPtr->onTarget;
    s_state[39] = (int32_t)t2->teamStatsPtr->onTarget;
    s_state[40] = (int32_t)t1->teamStatsPtr->cornersWon;
    s_state[41] = (int32_t)t2->teamStatsPtr->cornersWon;
    s_state[42] = (int32_t)t1->teamStatsPtr->foulsConceded;
    s_state[43] = (int32_t)t2->teamStatsPtr->foulsConceded;
    s_state[44] = (int32_t)t1->spinTimer;
    s_state[45] = (int32_t)t2->spinTimer;
    s_state[46] = s_panicked;
    s_state[47] = (int32_t)_panicReasonCode;

    TeamGeneralInfo *teams[2] = { t1, t2 };
    for (int ti = 0; ti < 2; ti++) {
        TeamGeneralInfo *t = teams[ti];
        for (int pi = 0; pi < 11; pi++) {
            int32_t *dst = &s_state[STATE_HEADER_INTS + (ti * 11 + pi) * STATE_PLAYER_INTS];
            const Sprite *s = (t && t->spritesTable) ? t->spritesTable[pi] : NULL;
            if (!s) {
                memset(dst, 0, sizeof(int32_t) * STATE_PLAYER_INTS);
                continue;
            }
            dst[0]  = (int32_t)s->x.s.i;
            dst[1]  = (int32_t)s->y.s.i;
            dst[2]  = (int32_t)s->z.s.i;
            dst[3]  = (int32_t)s->deltaX.raw;
            dst[4]  = (int32_t)s->deltaY.raw;
            dst[5]  = (int32_t)s->direction;
            dst[6]  = (int32_t)s->playerState;
            dst[7]  = (int32_t)s->sentAway;
            dst[8]  = (int32_t)s->playerOrdinal;
            dst[9]  = (int32_t)s->imageIndex;
            dst[10] = (int32_t)s->cards;
            dst[11] = (int32_t)s->isMoving;
        }
    }
}

/* ====================================================================
 * 8. Exported WASM API
 * ==================================================================== */

static const uint8_t kDirMask[8] = {
    MATCH_UP,
    MATCH_UP | MATCH_RIGHT,
    MATCH_RIGHT,
    MATCH_DOWN | MATCH_RIGHT,
    MATCH_DOWN,
    MATCH_DOWN | MATCH_LEFT,
    MATCH_LEFT,
    MATCH_UP | MATCH_LEFT
};

SWOS_EXPORT int32_t swos_init(uint32_t seed, int32_t p1_skill, int32_t p2_skill,
                              int32_t game_len, int32_t p1_starts_up)
{
    s_frame = 0;
    s_sfxMask = 0;
    s_eventMask = 0;
    s_lastGoalTeam = 0;
    s_lastGoalSlot = -1;
    s_panicked = 0;
    _panicReasonCode = 0;

    /* DOS gameplay configuration matching the 1,800-match benchmark */
    _gDosGameplay = 1;
    _gDosView = 1;
    _dos_view_width = 320;
    _dos_view_height = 200;
    _sim_view_width = 320;
    _sim_view_height = 200;
    _sim_draw_width = 336;
    _screen_width = 336;
    _screen_height = 200;
    _gFrameStepInput = 1;

    _paused = 0;
    _showingUserStats = 0;
    _showStats = 0;
    _goIntoHighlightsLoop = 0;
    _replayState = 0;
    _quitToDos = 0;
    _inSubstitutesMenu = 0;
    _bench1Called = 0;
    _bench2Called = 0;
    _trainingGame = 0;
    _playGame = 1;
    _secondLeg = 0;
    _playingPenalties = 0;

    /* Pitch 0 = classic normal grass */
    _pitchNumberAndType = 0;

    /* Game length: 0=3min (30), 1=5min (18), 2=7min (12), 3=10min (9), 4=quick 2min */
    int quick2min = (game_len == 4);
    _gameLengthInGame = (uint16_t)(quick2min ? 0 : (game_len < 0 || game_len > 3 ? 0 : game_len));
    _gameLength = _gameLengthInGame;

    /* 4-4-2 tactics for both sides */
    _pl1Tactics = 0;
    _pl2Tactics = 0;

    /* Both teams controlled by MatchPlayerInput[0] and [1] */
    _topTeamPlayerNo = 1;
    _bottomTeamPlayerNo = 2;
    _topTeamCoachNo = 0;
    _bottomTeamCoachNo = 0;
    _pl1Coach = 0;
    _pl2Coach = 0;
    _team1Computer = 0;
    _team2Computer = 0;

    /* Initialize highlight ring pointers to valid _goalBase buffer
     * (normally done by SWOS.c startup; leaving _goalBasePtr NULL causes
     * InitCurrentGoalHighlight to zero memory at address 0!) */
    _goalBasePtr   = (uint8_t *)_goalBase;
    _currentHilPtr = (uint8_t *)_goalBase;
    _nextGoalPtr   = (uint8_t *)_goalBase + 19000;

    /* Populate clean synthetic squads */
    populate_synthetic_team(&_topTeamSaved, "SQUAD ONE", p1_skill > 0 ? p1_skill : 5);
    populate_synthetic_team(&_bottomTeamSaved, "SQUAD TWO", p2_skill > 0 ? p2_skill : 5);
    _topTeamPtr = &_topTeamInGame;
    _bottomTeamPtr = &_bottomTeamInGame;

    /* Reset clocks & input latch */
    _currentTick = 0;
    _currentGameTick = 0;
    _lastGameTick = 0;
    _frameCount = 0;
    MatchStep_Reset();

    /* Deterministic PRNG seed */
    seed_prngs(seed);

    /* Run authentic OpenSWOS match setup */
    InitGameRestoreTeams();

    /* Optional quick 2-minute arcade mode */
    if (quick2min) {
        _timeDelta = 45;
    }

    /* Optional side preference: p1_starts_up == 1 forces P1 on bottom (attacking up) */
    if (p1_starts_up == 1 || p1_starts_up == 0) {
        /* _teamPlayingUp == 2 swaps top/bottom in InitTeamsData so Team 1 sits at _bottomTeamData (attacking up) */
        _teamPlayingUp = (uint16_t)(p1_starts_up == 1 ? 2 : 1);
        _teamStarting = 1;
        StartingMatch();
    }

    /* Sync initial camera & sprite visibility */
    InitDisplaySprites();
    DrawSprites();
    export_state();
    return 0;
}

SWOS_EXPORT int32_t swos_skip_intro(void)
{
    if (_gameState == ST_STARTING_GAME || _gameState == ST_CAMERA_GOING_TO_SHOWERS) {
        _showFansCounter = 0;
        PrepareForInitialKick();
        InitDisplaySprites();
        DrawSprites();
        export_state();
    }
    return (int32_t)_gameState;
}

SWOS_EXPORT int32_t swos_step(int32_t p1_dir, int32_t p1_fire, int32_t p2_dir, int32_t p2_fire)
{
    s_sfxMask = 0;
    s_eventMask = 0;

    MatchPlayerInput in[MATCH_PLAYERS];
    memset(in, 0, sizeof(in));

    uint8_t c1 = (uint8_t)((p1_dir >= 0 && p1_dir <= 7) ? kDirMask[p1_dir] : 0);
    if (p1_fire) c1 |= MATCH_FIRE;
    uint8_t c2 = (uint8_t)((p2_dir >= 0 && p2_dir <= 7) ? kDirMask[p2_dir] : 0);
    if (p2_fire) c2 |= MATCH_FIRE;

    in[0].controls = c1;
    in[1].controls = c2;

    MatchStep_ApplyInput(in, s_frame);
    MatchStep_AdvanceClock();

    GameFrameResult res = GameLoop_Frame();
    s_frame++;

    /* Keep _replayState / _goIntoHighlightsLoop suppressed in headless browser play */
    _replayState = 0;
    _goIntoHighlightsLoop = 0;

    export_state();
    return (int32_t)res;
}

SWOS_EXPORT const int32_t *swos_state_ptr(void)
{
    return s_state;
}

SWOS_EXPORT int32_t swos_state_ints(void)
{
    return STATE_TOTAL_INTS;
}
