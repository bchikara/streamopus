import express from 'express';
import { optionalAuth, protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import {
  bookingCreateLimiter, bookingHostLimiter, canonicalSlug, bookingManageLimiter, bookingPageCapLimiter, bookingReadLimiter, bookingUploadLimiter,
} from '../middleware/bookingLimits';
import {
  getGuestHeadshot, getGuests, getPages, getReleasePdf, getReleases, postHostCancel, postPage, postRelease, putPage, putRelease, removePage, removeRelease,
} from '../controllers/guestBookingHostController';
import {
  getBookingPage, getBookingSlots, getManaged, getManagedSlots, getOwnHeadshot, postBooking, postGuestCancel, postReschedule, postConfirmSignature, postSeen, postSign, putBookingPhoto, putHeadshot,
} from '../controllers/guestBookingPublicController';
import { MAX_HEADSHOT_BYTES } from '../services/guestBooking/headshot';

/** Guest booking (/api/guest-booking; tracker pod-guest-booking, services/guestBooking/). */
const router = express.Router();

const own = [protect, fullAccountOnly, bookingHostLimiter];
router.get('/pages', ...own, getPages);
router.post('/pages', ...own, postPage);
router.put('/pages/:id', ...own, putPage);
router.delete('/pages/:id', ...own, removePage);
router.get('/releases', ...own, getReleases);
router.post('/releases', ...own, postRelease);
router.put('/releases/:id', ...own, putRelease);
router.delete('/releases/:id', ...own, removeRelease);
router.get('/guests', ...own, getGuests);
router.post('/guests/:id/cancel', ...own, postHostCancel);
router.get('/guests/:id/headshot', ...own, getGuestHeadshot);
router.get('/guests/:id/release.pdf', ...own, getReleasePdf);

router.get('/public/:slug', canonicalSlug, bookingReadLimiter, getBookingPage);
router.get('/public/:slug/slots', canonicalSlug, bookingReadLimiter, getBookingSlots);
router.post('/public/:slug/book', canonicalSlug, bookingCreateLimiter, bookingPageCapLimiter, postBooking);

const photo = express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'application/octet-stream'], limit: MAX_HEADSHOT_BYTES + 1 });
router.put('/photo/:photoKey', bookingUploadLimiter, photo, putBookingPhoto);
router.get('/manage/:token', bookingManageLimiter, getManaged);
router.get('/manage/:token/slots', bookingManageLimiter, getManagedSlots);
router.post('/manage/:token/reschedule', bookingManageLimiter, postReschedule);
router.post('/manage/:token/cancel', bookingManageLimiter, postGuestCancel);
router.post('/manage/:token/sign', bookingManageLimiter, optionalAuth, postSign);
router.post('/manage/:token/confirm-signature', bookingManageLimiter, postConfirmSignature);
router.put('/manage/:token/headshot', bookingUploadLimiter, photo, putHeadshot);
router.get('/manage/:token/headshot', bookingManageLimiter, getOwnHeadshot);
router.post('/manage/:token/seen', bookingManageLimiter, protect, postSeen);

export default router;
