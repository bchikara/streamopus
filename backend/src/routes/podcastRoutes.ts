import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter, heavyWorkLimiter, publicFileLimiter } from '../middleware/rateLimit';
import { createPodcast, getPodcast, listPodcasts, listSources, podcastMeta, removePodcast, updatePodcast, uploadCover } from '../controllers/podcastController';
import { createEpisode, removeEpisode, retryEpisode, updateEpisode } from '../controllers/podcastEpisodeController';
import { getChapters, getCover, getEnclosure, getFeed, getTranscript } from '../controllers/podcastFeedController';
import { addToPodcastIndex, getDistribution, setDirectory, setExtras, setFeedEmail } from '../controllers/podcastDistributionController';
import { COVER_MAX_BYTES } from '../services/podcast/cover';

/** The owner's podcasts (/api/podcasts, signed in). */
export const podcastRouter = express.Router();

const cover = multer({ storage: multer.memoryStorage(), limits: { fileSize: COVER_MAX_BYTES, files: 1 } });
const coverUpload = (req: Request, res: Response, next: NextFunction) => {
  cover.single('file')(req, res, (error: unknown) => {
    if (!error) { next(); return; }
    const big = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE';
    res.status(big ? 413 : 400).json({ success: false, message: big ? 'The cover is larger than 10 MB.' : 'The cover could not be read.' });
  });
};

podcastRouter.use(protect, editorLimiter);
podcastRouter.get('/meta', podcastMeta);
podcastRouter.get('/', listPodcasts);
podcastRouter.post('/', createPodcast);
podcastRouter.get('/:id', getPodcast);
podcastRouter.patch('/:id', updatePodcast);
podcastRouter.delete('/:id', removePodcast);
podcastRouter.put('/:id/cover', heavyWorkLimiter, coverUpload, uploadCover);
podcastRouter.get('/:id/sources', listSources);
podcastRouter.get('/:id/distribution', getDistribution);
podcastRouter.put('/:id/distribution/email', setFeedEmail);
podcastRouter.put('/:id/distribution/extras', setExtras);
podcastRouter.put('/:id/distribution/directories/:dir', setDirectory);
podcastRouter.post('/:id/distribution/podcastindex', heavyWorkLimiter, addToPodcastIndex);
podcastRouter.post('/:id/episodes', heavyWorkLimiter, createEpisode);
podcastRouter.patch('/:id/episodes/:episodeId', updateEpisode);
podcastRouter.post('/:id/episodes/:episodeId/retry', heavyWorkLimiter, retryEpisode);
podcastRouter.delete('/:id/episodes/:episodeId', removeEpisode);

/** The public feed and files (/api/pod, no sign-in): the addresses podcast apps keep. */
export const podcastFeedRouter = express.Router();
podcastFeedRouter.use(publicFileLimiter);

podcastFeedRouter.get('/:slug/feed.xml', getFeed);
podcastFeedRouter.get('/:slug/cover.:ext', getCover);
podcastFeedRouter.get('/:slug/e/:guid/chapters.json', getChapters);
podcastFeedRouter.get('/:slug/e/:guid/transcript.:ext', getTranscript);
// Express answers HEAD with the GET handler; the handler sends headers only.
podcastFeedRouter.get('/:slug/e/:file', getEnclosure);
