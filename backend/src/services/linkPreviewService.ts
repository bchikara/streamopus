import axios from 'axios';
import * as cheerio from 'cheerio';
import Redis from 'ioredis';
import { logger } from '../utils/logger';
import type { LinkPreviewData } from '../types/services';

export type { LinkPreviewData } from '../types/services';

// Create Redis client using same config as Bull queues
const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379'),
  retryStrategy(times) {
    const delay = Math.min(times * 50, 2000);
    return delay;
  },
  maxRetriesPerRequest: 3,
  lazyConnect: true, // Don't connect until first use
});

// Fallback in-memory cache if Redis fails
const memoryCache = new Map<string, { data: LinkPreviewData | null; timestamp: number }>();
const CACHE_KEY_PREFIX = 'link_preview:';
const CACHE_TTL = 24 * 60 * 60; // 24 hours in seconds
const CACHE_TTL_MS = CACHE_TTL * 1000; // 24 hours in milliseconds

// Track Redis connection status
let redisAvailable = false;

redis.on('ready', () => {
  redisAvailable = true;
  logger.debug('[LinkPreview] Redis connected');
});

redis.on('error', (err) => {
  redisAvailable = false;
  logger.warn('[LinkPreview] Redis error, using memory cache:', { value: err.message });
});

/**
 * Get cached preview if available and not expired
 * Uses Redis with fallback to in-memory cache
 * Returns null if no cache found
 */
async function getCachedPreview(url: string): Promise<LinkPreviewData | null> {
  // Try Redis first if available
  if (redisAvailable) {
    try {
      const cached = await redis.get(`${CACHE_KEY_PREFIX}${url}`);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (error) {
      logger.warn('[LinkPreview] Redis get failed, using memory cache');
    }
  }

  // Fallback to in-memory cache
  const cached = memoryCache.get(url);
  if (!cached) return null;

  const isExpired = Date.now() - cached.timestamp > CACHE_TTL_MS;
  if (isExpired) {
    memoryCache.delete(url);
    return null;
  }

  return cached.data;
}

/**
 * Cache preview data
 * Uses Redis with fallback to in-memory cache
 */
async function cachePreview(url: string, data: LinkPreviewData | null): Promise<void> {
  // Try Redis first if available
  if (redisAvailable) {
    try {
      await redis.setex(
        `${CACHE_KEY_PREFIX}${url}`,
        CACHE_TTL,
        JSON.stringify(data)
      );
      return; // Success, no need for memory cache
    } catch (error) {
      logger.warn('[LinkPreview] Redis set failed, using memory cache');
    }
  }

  // Fallback to in-memory cache
  memoryCache.set(url, {
    data,
    timestamp: Date.now(),
  });
}

/**
 * Fetch link preview metadata from a URL
 * Extracts Open Graph, Twitter Card, and standard meta tags
 * Includes 24-hour caching to prevent redundant fetches
 */
export async function fetchLinkPreview(url: string): Promise<LinkPreviewData | null> {
  // Check cache first
  const cached = await getCachedPreview(url);
  if (cached !== null) {
    return cached;
  }
  try {
    // Validate URL
    const urlObj = new URL(url);
    if (!['http:', 'https:'].includes(urlObj.protocol)) {
      logger.debug(`[LinkPreview] Invalid protocol: ${urlObj.protocol}`);
      return null;
    }

    // Fetch the page with a timeout
    const response = await axios.get(url, {
      timeout: 10000,
      maxRedirects: 5,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; OpusBot/1.0; +https://opus.com)',
        'Accept': 'text/html,application/xhtml+xml',
      },
      validateStatus: (status) => status < 400,
    });

    const html = response.data;
    const $ = cheerio.load(html);

    // Extract metadata with priority: Open Graph > Twitter Card > Standard meta tags
    const preview: LinkPreviewData = {
      url: url,
    };

    // Title (og:title > twitter:title > <title>)
    preview.title =
      $('meta[property="og:title"]').attr('content') ||
      $('meta[name="twitter:title"]').attr('content') ||
      $('title').text() ||
      undefined;

    // Description (og:description > twitter:description > meta description)
    preview.description =
      $('meta[property="og:description"]').attr('content') ||
      $('meta[name="twitter:description"]').attr('content') ||
      $('meta[name="description"]').attr('content') ||
      undefined;

    // Image (og:image > twitter:image)
    const imageUrl =
      $('meta[property="og:image"]').attr('content') ||
      $('meta[property="og:image:url"]').attr('content') ||
      $('meta[name="twitter:image"]').attr('content') ||
      undefined;

    // Convert relative image URLs to absolute
    if (imageUrl) {
      try {
        preview.image = new URL(imageUrl, url).href;
      } catch {
        preview.image = imageUrl;
      }
    }

    // Site name (og:site_name > twitter:site > domain)
    preview.siteName =
      $('meta[property="og:site_name"]').attr('content') ||
      $('meta[name="twitter:site"]').attr('content')?.replace('@', '') ||
      urlObj.hostname ||
      undefined;

    // Favicon
    const faviconUrl =
      $('link[rel="icon"]').attr('href') ||
      $('link[rel="shortcut icon"]').attr('href') ||
      $('link[rel="apple-touch-icon"]').attr('href') ||
      `/favicon.ico`;

    if (faviconUrl) {
      try {
        preview.favicon = new URL(faviconUrl, url).href;
      } catch {
        preview.favicon = faviconUrl;
      }
    }

    // Truncate long text
    if (preview.title && preview.title.length > 200) {
      preview.title = preview.title.substring(0, 197) + '...';
    }
    if (preview.description && preview.description.length > 500) {
      preview.description = preview.description.substring(0, 497) + '...';
    }

    logger.debug(`[LinkPreview] Fetched preview for: ${url}`);

    // Cache the successful result
    cachePreview(url, preview);

    return preview;
  } catch (error: any) {
    logger.error(`LinkPreview fetch failed for ${url}`, { error: error.message });

    // Cache the failure (null) to prevent retrying immediately
    cachePreview(url, null);

    return null;
  }
}

/**
 * Extract URLs from text
 */
export function extractUrls(text: string): string[] {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  return text.match(urlRegex) || [];
}

/**
 * Detect if a message contains URLs
 */
export function hasUrls(text: string): boolean {
  return extractUrls(text).length > 0;
}
