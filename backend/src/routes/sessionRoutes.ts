import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import express from 'express';
import { listPresence } from '../controllers/presenceController';
import { optionalAuth, protect } from '../middleware/authMiddleware';
import { inviteLimiter, sessionEntryIpLimiter, sessionEntryLimiter } from '../middleware/rateLimit';
import { joinLinkReadLimiter } from '../middleware/publicPageLimits';
import { removeInvite, sendInvites } from '../controllers/inviteController';
import { enterSession, getInviteLinks, reportCheck, resetInviteLink } from '../controllers/sessionEntryController';
import {
  createSession,
  getSessions,
  getSession,
  updateSession,
  deleteSession,
  getSessionScript,
  updateSessionScript,
  joinByToken,
} from '../controllers/sessionController';
import { getRecordProgram, putRecordProgram } from '../controllers/programRecordingController';
import { getRecordingMode, putRecordingMode } from '../controllers/recordingModeController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { deleteListing, getListings, putListing, putListingThumbnail } from '../controllers/streamListingController';
import { streamListingLimiter } from '../middleware/streamLimits';
import { getShow, postShowAction, putShowBanners } from '../controllers/showController';
import { getSessionPacks, postSessionLook } from '../controllers/packLookController';
import { getSessionScenes, putSessionScenes } from '../controllers/sessionScenesController';
import { getAlerts, getAlertSpeech, postAlertControl, postTestAlert } from '../controllers/alertsController';
import { getPlaybackFile, getPlaybackLibrary, postPlayback } from '../controllers/playbackController';
import { getHostSetups } from '../controllers/hostSetupsController';
import { getProgram } from '../controllers/programViewController';
import { getConsent, postConsent } from '../controllers/consentController';
import { getRoles, postRole } from '../controllers/sessionRoleController';
import { exportInteract } from '../controllers/interactController';
import { getWhiteboard, getWhiteboardFeed } from '../controllers/whiteboardController';
import { getRecap } from '../controllers/recapController';
import { deleteHighlight, getLiveTranscript, postHighlight, postLiveChunk, putLiveTranscript } from '../controllers/liveTranscriptController';
import { liveActionLimiter, liveChunkLimiter } from '../middleware/liveInsightLimits';
import { guestCreateIpLimiter, knockIpLimiter } from '../middleware/meetingLimits';
import { getKnock, getMeetingRoom, patchMeetingRoom, postAdmit, postDeny, postRecord } from '../controllers/meetingRoomController';
import { askReadLimiter, askSessionLimiter, askUserLimiter } from '../middleware/askLimits';
import { deleteAsk, getAsk, postAsk } from '../controllers/askToJoinController';

const router = express.Router();

// PUBLIC — resolve a share/join link (auth optional: a signed-in browser learns
// its seat). Declared before the protected '/:id' routes so 'join' isn't captured as a session id.
router.get('/join/:token', joinLinkReadLimiter, optionalAuth, joinByToken);
// Enter by link: signed-in visitors join the crew, others become a named guest.
router.post('/join/:token/enter', sessionEntryIpLimiter, sessionEntryLimiter, optionalAuth, guestCreateIpLimiter, knockIpLimiter, enterSession);
// Who is in the caller's sessions right now (live sockets only). Before '/:id'.
router.get('/presence', protect, listPresence);

router.post('/', protect, fullAccountOnly, requireActive('schedule', PAYER.self), createSession);
router.get('/', protect, getSessions);
router.get('/:id', protect, getSession);
router.put('/:id', protect, updateSession);
router.delete('/:id', protect, deleteSession);
router.get('/:id/invite-links', protect, getInviteLinks);
router.post('/:id/invite-links/reset', protect, requireActive('invite', PAYER.sessionParam), resetInviteLink);
router.post('/:id/invites', protect, requireActive('invite', PAYER.sessionParam), inviteLimiter, sendInvites);
router.delete('/:id/invites/:email', protect, inviteLimiter, removeInvite);
router.post('/:id/check', protect, reportCheck);
// The recap after the show (host and producers): length, people, uploads, clips, stream, next date.
router.get('/:id/recap', protect, getRecap);
// The studio's live transcript: anyone in the session sends their own mic; the crew reads, turns it on and highlights.
router.get('/:id/live-transcript', protect, getLiveTranscript);
router.put('/:id/live-transcript', protect, liveActionLimiter, putLiveTranscript);
router.post('/:id/live-transcript/chunks', protect, liveChunkLimiter, express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '2mb' }), postLiveChunk);
router.post('/:id/live-transcript/lines/:lineId/highlight', protect, liveActionLimiter, postHighlight);
router.delete('/:id/live-transcript/lines/:lineId/highlight', protect, liveActionLimiter, deleteHighlight);
// The host changes someone's seat, guest <-> producer, never while recording.
// A large meeting's lock, waiting room and recording (controllers/meetingRoomController.ts).
router.get('/:id/meeting-room', protect, getMeetingRoom);
router.patch('/:id/meeting-room', protect, liveActionLimiter, patchMeetingRoom);
router.post('/:id/meeting-room/admit', protect, liveActionLimiter, postAdmit);
router.post('/:id/meeting-room/deny', protect, liveActionLimiter, postDeny);
router.post('/:id/meeting-room/record', protect, liveActionLimiter, postRecord);
router.get('/:id/meeting-room/knock', protect, getKnock);
// Ask to join from the studio address (`:id` = slug or id; services/askToJoin.ts): signed in only, limited per person and per session.
router.post('/:id/ask-to-join', protect, askUserLimiter, askSessionLimiter, postAsk);
router.get('/:id/ask-to-join', protect, askReadLimiter, getAsk);
router.delete('/:id/ask-to-join', protect, askReadLimiter, deleteAsk);
router.get('/:id/roles', protect, getRoles);
router.post('/:id/roles', protect, postRole);
router.get('/:id/script', protect, getSessionScript);
router.put('/:id/script', protect, updateSessionScript);
// GET/PUT /api/sessions/:id/record-program — the "Also save the finished show" switch
router.get('/:id/record-program', protect, getRecordProgram);
router.put('/:id/record-program', protect, putRecordProgram);
// GET/PUT /api/sessions/:id/recording-mode — the "Audio only" switch
router.get('/:id/recording-mode', protect, getRecordingMode);
router.put('/:id/recording-mode', protect, putRecordingMode);

// The live Show panel: lower third, moment, countdown, goal, ticker, clean feed (host and producers).
router.get('/:id/show', protect, getShow);
router.post('/:id/show', protect, postShowAction);
router.put('/:id/show/banners', protect, putShowBanners);
// The Show panel's Look card: palette at once, a pack switch on air after one confirm (docs/THEME_PACKS.md).
router.post('/:id/look', protect, postSessionLook);
// The packs of the session's setup workspace, never the viewer's (Show panel presets and pack chips).
router.get('/:id/packs', protect, getSessionPacks);
// The studio's in-place scene editor: same rule as the Look card (host or producer); a save shows on stage at once.
router.get('/:id/scenes', protect, getSessionScenes);
router.put('/:id/scenes', protect, putSessionScenes);
// Alerts: the line, a test alert, pause/resume/skip/clear (host and producers); the spoken clip is public by random id for the stream renderer.
// Stream listings: title, description, thumbnail and privacy per signed-in destination, made on the platform ahead (stream-titles-schedule).
router.get('/:id/stream-listings', protect, getListings);
router.put('/:id/stream-listings/:destinationId', protect, fullAccountOnly, streamListingLimiter, putListing);
router.put('/:id/stream-listings/:destinationId/thumbnail', protect, fullAccountOnly, streamListingLimiter, express.raw({ type: ['image/jpeg', 'image/png', 'application/octet-stream'], limit: '2mb' }), putListingThumbnail);
router.delete('/:id/stream-listings/:destinationId', protect, streamListingLimiter, deleteListing);
router.get('/:id/alerts', protect, getAlerts);
router.post('/:id/alerts/test', protect, postTestAlert);
router.post('/:id/alerts/control', protect, postAlertControl);
router.get('/:id/alerts/speech/:clipId', getAlertSpeech);
// Polls and Q&A as CSV after the show (host and producers).
router.get('/:id/interact/export', protect, exportInteract);
// The whiteboard for the Library; the feed is the stream renderer's, authorised by its LiveKit token.
router.get('/:id/whiteboard', protect, getWhiteboard);
router.get('/:id/whiteboard/feed', getWhiteboardFeed);
// A clip played into the show (host and producers); its file is public by random id so the stream renderer can load it.
router.post('/:id/playback', protect, postPlayback);
router.get('/:id/playback/library', protect, getPlaybackLibrary);
router.get('/:id/playback/file/:itemId', getPlaybackFile);
// The host's saved setups for a producer's Go-live panel (only while the host is in the studio).
router.get('/:id/host-setups', protect, getHostSetups);
// Is a composed program on air (stream or finished-show recording)? Guests' "What viewers see" asks.
router.get('/:id/program', protect, getProgram);
// Recording consent: the line a guest agrees to before they are recorded, and their answer.
router.get('/:id/consent', protect, getConsent);
router.post('/:id/consent', protect, postConsent);

export default router;
