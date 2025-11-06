// Video effects processing using MediaPipe SelfieSegmentation
// MediaPipe is loaded dynamically from local files

let segmenter: any = null;
let isInitializing = false;
let lastResults: any = null;
let scriptLoaded = false;

// Reusable canvases to avoid repeated allocation
let tempCanvas: HTMLCanvasElement | null = null;
let maskCanvas: HTMLCanvasElement | null = null;
let bgCanvas: HTMLCanvasElement | null = null;

// Frame skipping for better performance
let frameCount = 0;
const FRAME_SKIP = 2; // Skip 2 frames between segmentation runs

// Cached mask data for frame skipping
let cachedMaskData: ImageData | null = null;
let cachedMaskDimensions = { w: 0, h: 0 };

// Failure tracking to disable MediaPipe after too many errors
let consecutiveFailures = 0;
const MAX_FAILURES = 5;
let mediaPipeDisabled = false;

// Helper to validate dimensions
function validSize(n: any): boolean {
  return Number.isFinite(n) && n > 0;
}

// Helper to check if image is ready
function isImgReady(img: HTMLImageElement): boolean {
  return img.complete && validSize(img.naturalWidth) && validSize(img.naturalHeight);
}

// Load MediaPipe script dynamically from local files
async function loadMediaPipeScript(): Promise<void> {
  if (scriptLoaded) return;

  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Window is not available'));
      return;
    }

    // Check if already loaded
    if ((window as any).SelfieSegmentation) {
      scriptLoaded = true;
      resolve();
      return;
    }

    const script = document.createElement('script');
    // Load from local public folder instead of CDN
    script.src = '/mediapipe/selfie_segmentation/selfie_segmentation.js';
    script.onload = () => {
      console.log('✅ MediaPipe script loaded from local files');
      scriptLoaded = true;
      resolve();
    };
    script.onerror = () => {
      reject(new Error('Failed to load MediaPipe script from local files'));
    };
    document.head.appendChild(script);
  });
}

// Initialize MediaPipe SelfieSegmentation
async function initializeSelfieSegmentation() {
  if (segmenter) {
    return segmenter;
  }

  if (isInitializing) {
    // Wait for initialization to complete
    while (isInitializing) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return segmenter;
  }

  isInitializing = true;

  try {
    console.log('🚀 Initializing MediaPipe SelfieSegmentation...');

    // Load script first
    await loadMediaPipeScript();

    if (!(window as any).SelfieSegmentation) {
      throw new Error('SelfieSegmentation not available after loading script');
    }

    const SelfieSegmentationClass = (window as any).SelfieSegmentation;

    console.log('📦 Creating SelfieSegmentation instance...');

    // Try using CDN first for better compatibility, fallback to local files
    const USE_CDN = true; // Set to false to use local files

    segmenter = new SelfieSegmentationClass({
      locateFile: (file: string) => {
        if (USE_CDN) {
          // Use CDN for better compatibility and up-to-date files
          const url = `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1/${file}`;
          console.log('📥 Loading file from CDN:', file);
          return url;
        } else {
          // Point to local files in public folder
          const url = `/mediapipe/selfie_segmentation/${file}`;
          console.log('📥 Loading file from local:', file);
          return url;
        }
      }
    });

    console.log('⚙️ Setting up results handler...');
    // Set up results handler BEFORE calling setOptions
    segmenter.onResults((results: any) => {
      lastResults = results;
    });

    console.log('🎛️ Setting options...');
    // Now set options - this triggers WASM loading
    // Using modelSelection: 1 (landscape 256x144) for better performance and lower memory usage
    await segmenter.setOptions({
      modelSelection: 1, // 0 = general (256x256), 1 = landscape (256x144) - faster and less memory
      selfieMode: false,
    });

    // Give WASM a moment to fully initialize to prevent memory access errors
    await new Promise(resolve => setTimeout(resolve, 100));

    console.log('✅ MediaPipe SelfieSegmentation initialized successfully');
    isInitializing = false;
    return segmenter;
  } catch (error) {
    isInitializing = false;
    segmenter = null;
    console.error('❌ Failed to initialize MediaPipe SelfieSegmentation:', error);
    return null;
  }
}

// Load segmentation model
export async function loadSegmentationModel() {
  return await initializeSelfieSegmentation();
}

// Reset MediaPipe state (useful for recovery from errors)
export function resetMediaPipe() {
  console.log('🔄 Resetting MediaPipe state...');
  segmenter = null;
  isInitializing = false;
  lastResults = null;
  cachedMaskData = null;
  consecutiveFailures = 0;
  mediaPipeDisabled = false;
  frameCount = 0;
}

// Process a single frame and get segmentation mask
async function getSegmentationMask(
  video: HTMLVideoElement,
  W: number,
  H: number
): Promise<{ maskData: ImageData; maskW: number; maskH: number } | null> {
  try {
    // If MediaPipe is disabled due to too many failures, return null
    if (mediaPipeDisabled) {
      return null;
    }

    // If too many failures, disable MediaPipe and log once
    if (consecutiveFailures >= MAX_FAILURES) {
      if (!mediaPipeDisabled) {
        console.warn('⚠️ MediaPipe disabled after repeated failures. Video will display without effects.');
        mediaPipeDisabled = true;
      }
      return null;
    }

    // Validate video dimensions before processing
    if (!video || !validSize(W) || !validSize(H)) {
      return null;
    }

    // Ensure video is ready
    if (video.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA) {
      return null;
    }

    const seg = await loadSegmentationModel();
    if (!seg) {
      consecutiveFailures++;
      return null;
    }

    // Clear previous results
    lastResults = null;

    // Send the video frame for processing
    try {
      await seg.send({ image: video });
    } catch (sendError: any) {
      consecutiveFailures++;
      // Only log first few errors to avoid console spam
      if (consecutiveFailures <= 3) {
        console.error('MediaPipe send error:', sendError.message);
        if (consecutiveFailures === 1) {
          console.warn('💡 Tip: This error may occur if video effects are applied before the video is fully ready. Effects will be disabled after multiple failures.');
        }
      }
      // Reset segmenter on error
      segmenter = null;
      isInitializing = false;
      return null;
    }

    // Wait for results
    let waitCount = 0;
    while (!lastResults && waitCount < 20) {
      await new Promise(resolve => setTimeout(resolve, 10));
      waitCount++;
    }

    if (!lastResults || !lastResults.segmentationMask) {
      consecutiveFailures++;
      return null;
    }

    // Success! Reset failure counter
    consecutiveFailures = 0;

    const mask = lastResults.segmentationMask;
    if (!mask || !mask.width || !mask.height) {
      return null;
    }

    const maskW = mask.width;
    const maskH = mask.height;

    if (maskW <= 0 || maskH <= 0) {
      return null;
    }

    // Create mask canvas and draw the mask
    if (!maskCanvas) {
      maskCanvas = document.createElement('canvas');
    }
    maskCanvas.width = maskW;
    maskCanvas.height = maskH;
    const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (!mctx) {
      return null;
    }

    mctx.drawImage(mask, 0, 0, maskW, maskH);
    const maskData = mctx.getImageData(0, 0, maskW, maskH);

    return { maskData, maskW, maskH };
  } catch (error) {
    console.error('MediaPipe segmentation error:', error);
    return null;
  }
}

// Apply blur effect with MediaPipe
export async function applyBlurEffect(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  blurAmount: number
) {
  const ctx = canvas.getContext('2d', { willReadFrequently: false, alpha: false });
  if (!ctx) return;

  const W = Math.floor(video.videoWidth || canvas.width || 0);
  const H = Math.floor(video.videoHeight || canvas.height || 0);

  if (W <= 0 || H <= 0) return;

  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }

  if (video.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA) return;

  if (!blurAmount || blurAmount <= 0) {
    ctx.drawImage(video, 0, 0, W, H);
    return;
  }

  // Frame skipping - only run segmentation every Nth frame
  frameCount++;
  const shouldRunSegmentation = frameCount % (FRAME_SKIP + 1) === 0;

  try {
    let maskData: ImageData;
    let maskW: number;
    let maskH: number;

    if (shouldRunSegmentation) {
      const result = await getSegmentationMask(video, W, H);

      if (!result) {
        // No segmentation available, use cached or show plain video
        if (!cachedMaskData) {
          ctx.drawImage(video, 0, 0, W, H);
          return;
        }
        maskData = cachedMaskData;
        maskW = cachedMaskDimensions.w;
        maskH = cachedMaskDimensions.h;
      } else {
        maskData = result.maskData;
        maskW = result.maskW;
        maskH = result.maskH;

        // Cache for next frames
        cachedMaskData = maskData;
        cachedMaskDimensions = { w: maskW, h: maskH };
      }
    } else {
      // Reuse cached mask from previous frame
      if (!cachedMaskData) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }
      maskData = cachedMaskData;
      maskW = cachedMaskDimensions.w;
      maskH = cachedMaskDimensions.h;
    }

    // Create blurred background
    if (!bgCanvas) {
      bgCanvas = document.createElement('canvas');
    }
    bgCanvas.width = W;
    bgCanvas.height = H;
    const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: false, alpha: false });
    if (!bgCtx) return;
    bgCtx.filter = `blur(${blurAmount}px)`;
    bgCtx.drawImage(video, 0, 0, W, H);
    bgCtx.filter = 'none';
    const bgData = bgCtx.getImageData(0, 0, W, H);

    // Get video data
    ctx.drawImage(video, 0, 0, W, H);
    const videoData = ctx.getImageData(0, 0, W, H);

    // Composite using mask
    const output = ctx.createImageData(W, H);
    const threshold = 0.5;

    const videoPixels = videoData.data;
    const bgPixels = bgData.data;
    const maskPixels = maskData.data;
    const outputPixels = output.data;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const outIdx = (y * W + x) * 4;
        const maskX = Math.floor((x / W) * maskW);
        const maskY = Math.floor((y / H) * maskH);
        const maskIdx = (maskY * maskW + maskX) * 4;

        // MediaPipe mask: 255 = person, 0 = background
        const personValue = maskPixels[maskIdx] / 255;

        if (personValue > threshold) {
          // Show person (original video)
          outputPixels[outIdx] = videoPixels[outIdx];
          outputPixels[outIdx + 1] = videoPixels[outIdx + 1];
          outputPixels[outIdx + 2] = videoPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        } else {
          // Show blurred background
          outputPixels[outIdx] = bgPixels[outIdx];
          outputPixels[outIdx + 1] = bgPixels[outIdx + 1];
          outputPixels[outIdx + 2] = bgPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        }
      }
    }

    ctx.putImageData(output, 0, 0);

  } catch (err) {
    console.error('⚠️ Blur effect error:', err);
    ctx.drawImage(video, 0, 0, W, H);
  }
}

// Apply virtual background with MediaPipe
export async function applyVirtualBackground(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  backgroundImage: HTMLImageElement
) {
  const ctx = canvas.getContext('2d', { willReadFrequently: false, alpha: false });
  if (!ctx) return;

  const W = Math.floor(video.videoWidth || canvas.width || 0);
  const H = Math.floor(video.videoHeight || canvas.height || 0);

  if (W <= 0 || H <= 0) return;

  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }

  if (!isImgReady(backgroundImage)) {
    ctx.drawImage(video, 0, 0, W, H);
    return;
  }

  if (video.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA) return;

  // Frame skipping
  frameCount++;
  const shouldRunSegmentation = frameCount % (FRAME_SKIP + 1) === 0;

  try {
    let maskData: ImageData;
    let maskW: number;
    let maskH: number;

    if (shouldRunSegmentation) {
      const result = await getSegmentationMask(video, W, H);

      if (!result) {
        if (!cachedMaskData) {
          ctx.drawImage(video, 0, 0, W, H);
          return;
        }
        maskData = cachedMaskData;
        maskW = cachedMaskDimensions.w;
        maskH = cachedMaskDimensions.h;
      } else {
        maskData = result.maskData;
        maskW = result.maskW;
        maskH = result.maskH;

        cachedMaskData = maskData;
        cachedMaskDimensions = { w: maskW, h: maskH };
      }
    } else {
      if (!cachedMaskData) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }
      maskData = cachedMaskData;
      maskW = cachedMaskDimensions.w;
      maskH = cachedMaskDimensions.h;
    }

    // Draw background
    if (!bgCanvas) {
      bgCanvas = document.createElement('canvas');
    }
    bgCanvas.width = W;
    bgCanvas.height = H;
    const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: false, alpha: false });
    if (!bgCtx) return;
    bgCtx.drawImage(backgroundImage, 0, 0, W, H);
    const bgData = bgCtx.getImageData(0, 0, W, H);

    // Get video data
    ctx.drawImage(video, 0, 0, W, H);
    const videoData = ctx.getImageData(0, 0, W, H);

    // Composite using mask
    const output = ctx.createImageData(W, H);
    const threshold = 0.5;

    const videoPixels = videoData.data;
    const bgPixels = bgData.data;
    const maskPixels = maskData.data;
    const outputPixels = output.data;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const outIdx = (y * W + x) * 4;
        const maskX = Math.floor((x / W) * maskW);
        const maskY = Math.floor((y / H) * maskH);
        const maskIdx = (maskY * maskW + maskX) * 4;

        // MediaPipe mask: 255 = person, 0 = background
        const personValue = maskPixels[maskIdx] / 255;

        if (personValue > threshold) {
          // Show person (original video)
          outputPixels[outIdx] = videoPixels[outIdx];
          outputPixels[outIdx + 1] = videoPixels[outIdx + 1];
          outputPixels[outIdx + 2] = videoPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        } else {
          // Show blurred background
          outputPixels[outIdx] = bgPixels[outIdx];
          outputPixels[outIdx + 1] = bgPixels[outIdx + 1];
          outputPixels[outIdx + 2] = bgPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        }
      }
    }

    ctx.putImageData(output, 0, 0);

  } catch (err) {
    console.error('⚠️ Background effect error:', err);
    ctx.drawImage(video, 0, 0, W, H);
  }
}

// Start rendering loop for effects
export function startEffectRendering(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  effect: { type: 'blur' | 'background'; value: string | null },
  backgroundImage?: HTMLImageElement
): () => void {
  let animationFrameId: number;
  let isRunning = true;
  let inFlight = false;
  let lastFrameTime = 0;
  const TARGET_FPS = 30;
  const FRAME_INTERVAL = 1000 / TARGET_FPS;

  async function render(timestamp: number = 0) {
    if (!isRunning || !video || !canvas) {
      return;
    }

    const elapsed = timestamp - lastFrameTime;
    if (elapsed < FRAME_INTERVAL) {
      animationFrameId = requestAnimationFrame(render);
      return;
    }

    if (inFlight) {
      animationFrameId = requestAnimationFrame(render);
      return;
    }

    lastFrameTime = timestamp;
    inFlight = true;

    try {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0 || video.videoHeight === 0) {
        inFlight = false;
        animationFrameId = requestAnimationFrame(render);
        return;
      }

      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: false, alpha: false });
      if (!ctx) {
        return;
      }

      const shouldApplyBlur = effect.type === 'blur' && effect.value && parseInt(effect.value) > 0;
      const shouldApplyBackground = effect.type === 'background' && backgroundImage;

      if (shouldApplyBlur) {
        await applyBlurEffect(video, canvas, parseInt(effect.value));
      } else if (shouldApplyBackground) {
        await applyVirtualBackground(video, canvas, backgroundImage);
      } else {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
    } catch (error) {
      console.error('❌ Effect rendering error:', error);
      const ctx = canvas.getContext('2d', { willReadFrequently: false, alpha: false });
      if (ctx && video.readyState >= 2 && video.videoWidth > 0) {
        if (canvas.width === 0 || canvas.height === 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        } catch (drawError) {
          console.error('Failed to draw fallback video:', drawError);
        }
      }
    } finally {
      inFlight = false;
      animationFrameId = requestAnimationFrame(render);
    }
  }

  render();

  return () => {
    isRunning = false;
    if (animationFrameId) {
      cancelAnimationFrame(animationFrameId);
    }
  };
}
