// Video effects processing using TensorFlow.js Body Segmentation
import * as bodySegmentation from '@tensorflow-models/body-segmentation';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-webgl';

let segmenter: bodySegmentation.BodySegmenter | null = null;
let isInitializing = false;

// Reusable canvases to avoid repeated allocation
let tempCanvas: HTMLCanvasElement | null = null;
let maskCanvas: HTMLCanvasElement | null = null;
let bgCanvas: HTMLCanvasElement | null = null;

// Frame skipping for better performance
let frameCount = 0;
const FRAME_SKIP = 1; // Process every 2nd frame (balanced performance)

// Cached mask data for frame skipping
let cachedMaskData: ImageData | null = null;
let cachedMaskDimensions = { w: 0, h: 0 };

// Memory cleanup counter
let memoryCleanupCounter = 0;
const MEMORY_CLEANUP_INTERVAL = 300; // Clean up GPU memory every 300 frames (~10 seconds at 30fps)

// Helper to validate dimensions
function validSize(n: any): boolean {
  return Number.isFinite(n) && n > 0;
}

// Helper to check if image is ready
function isImgReady(img: HTMLImageElement): boolean {
  return img.complete && validSize(img.naturalWidth) && validSize(img.naturalHeight);
}

// Ensure TensorFlow.js backend is ready
async function ensureTfReady() {
  try {
    const currentBackend = tf.getBackend();
    if (currentBackend !== 'webgl') {
      await tf.setBackend('webgl');
    }
    await tf.ready();
  } catch (error) {
    console.error('Failed to initialize TensorFlow.js backend:', error);
  }
}

// Initialize TensorFlow Body Segmentation with SelfieSegmentation model
async function initializeBodySegmentation() {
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
    // Ensure TFJS backend is ready first
    await ensureTfReady();

    // Create the segmenter using SelfieSegmentation model
    // Use 'landscape' model for better performance (faster than 'general')
    segmenter = await bodySegmentation.createSegmenter(
      bodySegmentation.SupportedModels.MediaPipeSelfieSegmentation,
      {
        runtime: 'tfjs',
        modelType: 'landscape', // Faster than 'general'
      }
    );

    isInitializing = false;
    return segmenter;
  } catch (error) {
    isInitializing = false;
    console.error('Failed to initialize TensorFlow Body Segmentation:', error);
    return null;
  }
}

// Load segmentation model
export async function loadSegmentationModel() {
  return await initializeBodySegmentation();
}

// Apply blur effect with optimizations
export async function applyBlurEffect(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  blurAmount: number
) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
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
  const shouldRunSegmentation = frameCount % FRAME_SKIP === 0;

  // Periodic GPU memory cleanup
  memoryCleanupCounter++;
  if (memoryCleanupCounter >= MEMORY_CLEANUP_INTERVAL) {
    memoryCleanupCounter = 0;
    // Force TensorFlow to clean up unused tensors
    const numTensors = tf.memory().numTensors;
    if (numTensors > 50) { // Only if there are many tensors
      tf.engine().startScope();
      tf.engine().endScope();
      console.log('🧹 GPU memory cleanup - Tensors before:', numTensors, 'After:', tf.memory().numTensors);
    }
  }

  try {
    const seg = await loadSegmentationModel();
    if (!seg) {
      ctx.drawImage(video, 0, 0, W, H);
      return;
    }

    // Reuse temp canvas
    if (!tempCanvas) {
      tempCanvas = document.createElement('canvas');
    }
    tempCanvas.width = W;
    tempCanvas.height = H;
    const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: false, alpha: false });
    if (!tempCtx) {
      ctx.drawImage(video, 0, 0, W, H);
      return;
    }
    tempCtx.drawImage(video, 0, 0, W, H);

    // Only run segmentation on certain frames
    let maskData: ImageData;
    let maskW: number;
    let maskH: number;

    if (shouldRunSegmentation) {
      const result = await seg.segmentPeople(tempCanvas, {
        flipHorizontal: false,
        multiSegmentation: false,
        segmentBodyParts: false,
      });

      if (!result || result.length === 0) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      const rawMask = result[0]?.mask;
      if (!rawMask) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      const maskTensor = (rawMask as any).mask;
      if (!maskTensor || !maskTensor.shape || maskTensor.shape.length === 0) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      [maskH, maskW] = maskTensor.shape;

      if (!maskH || !maskW || maskH <= 0 || maskW <= 0) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      // Reuse mask canvas
      if (!maskCanvas) {
        maskCanvas = document.createElement('canvas');
      }
      maskCanvas.width = maskW;
      maskCanvas.height = maskH;

      await tf.browser.toPixels(maskTensor, maskCanvas);

      // IMPORTANT: Dispose the tensor to prevent memory leak
      maskTensor.dispose();

      const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
      if (!mctx) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      maskData = mctx.getImageData(0, 0, maskW, maskH);

      // Cache for next frames
      cachedMaskData = maskData;
      cachedMaskDimensions = { w: maskW, h: maskH };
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

    // Reuse bg canvas
    if (!bgCanvas) {
      bgCanvas = document.createElement('canvas');
    }
    bgCanvas.width = W;
    bgCanvas.height = H;
    const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!bgCtx) return;
    bgCtx.filter = `blur(${blurAmount}px)`;
    bgCtx.drawImage(video, 0, 0, W, H);
    bgCtx.filter = 'none';
    const bgData = bgCtx.getImageData(0, 0, W, H);

    const videoCtx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!videoCtx) return;
    videoCtx.drawImage(video, 0, 0, W, H);
    const videoData = videoCtx.getImageData(0, 0, W, H);

    const output = ctx.createImageData(W, H);
    const threshold = 128;

    // Optimized pixel loop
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
        const personValue = maskPixels[maskIdx];

        if (personValue > threshold) {
          outputPixels[outIdx] = videoPixels[outIdx];
          outputPixels[outIdx + 1] = videoPixels[outIdx + 1];
          outputPixels[outIdx + 2] = videoPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        } else {
          outputPixels[outIdx] = bgPixels[outIdx];
          outputPixels[outIdx + 1] = bgPixels[outIdx + 1];
          outputPixels[outIdx + 2] = bgPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        }
      }
    }

    ctx.putImageData(output, 0, 0);

  } catch (err) {
    console.error('⚠️ Effect error, showing plain video:', err);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(video, 0, 0, W, H);
  }
}

// Apply virtual background with optimizations
export async function applyVirtualBackground(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  backgroundImage: HTMLImageElement
) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) return;

  const W = Math.floor(video.videoWidth || canvas.width || 0);
  const H = Math.floor(video.videoHeight || canvas.height || 0);

  if (W <= 0 || H <= 0) {
    console.warn('⚠️ Invalid dimensions:', { W, H });
    return;
  }

  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }

  if (!isImgReady(backgroundImage)) {
    ctx.drawImage(video, 0, 0, W, H);
    return;
  }

  if (video.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA) return;

  // Frame skipping - only run segmentation every Nth frame
  frameCount++;
  const shouldRunSegmentation = frameCount % FRAME_SKIP === 0;

  // Periodic GPU memory cleanup
  memoryCleanupCounter++;
  if (memoryCleanupCounter >= MEMORY_CLEANUP_INTERVAL) {
    memoryCleanupCounter = 0;
    // Force TensorFlow to clean up unused tensors
    const numTensors = tf.memory().numTensors;
    if (numTensors > 50) { // Only if there are many tensors
      tf.engine().startScope();
      tf.engine().endScope();
      console.log('🧹 GPU memory cleanup - Tensors before:', numTensors, 'After:', tf.memory().numTensors);
    }
  }

  try {
    const seg = await loadSegmentationModel();
    if (!seg) {
      ctx.drawImage(video, 0, 0, W, H);
      return;
    }

    // Reuse temp canvas
    if (!tempCanvas) {
      tempCanvas = document.createElement('canvas');
    }
    tempCanvas.width = W;
    tempCanvas.height = H;
    const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: false, alpha: false });
    if (!tempCtx) {
      ctx.drawImage(video, 0, 0, W, H);
      return;
    }
    tempCtx.drawImage(video, 0, 0, W, H);

    // Only run segmentation on certain frames
    let maskData: ImageData;
    let maskW: number;
    let maskH: number;

    if (shouldRunSegmentation) {
      const result = await seg.segmentPeople(tempCanvas, {
        flipHorizontal: false,
        multiSegmentation: false,
        segmentBodyParts: false,
      });

      if (!result || result.length === 0) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      const rawMask = result[0]?.mask;
      if (!rawMask) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      const maskTensor = (rawMask as any).mask;
      if (!maskTensor || !maskTensor.shape || maskTensor.shape.length === 0) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      [maskH, maskW] = maskTensor.shape;

      if (!maskH || !maskW || maskH <= 0 || maskW <= 0) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      // Reuse mask canvas
      if (!maskCanvas) {
        maskCanvas = document.createElement('canvas');
      }
      maskCanvas.width = maskW;
      maskCanvas.height = maskH;

      await tf.browser.toPixels(maskTensor, maskCanvas);

      // IMPORTANT: Dispose the tensor to prevent memory leak
      maskTensor.dispose();

      const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
      if (!mctx) {
        ctx.drawImage(video, 0, 0, W, H);
        return;
      }

      maskData = mctx.getImageData(0, 0, maskW, maskH);

      // Cache for next frames
      cachedMaskData = maskData;
      cachedMaskDimensions = { w: maskW, h: maskH };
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

    // Reuse bg canvas
    if (!bgCanvas) {
      bgCanvas = document.createElement('canvas');
    }
    bgCanvas.width = W;
    bgCanvas.height = H;
    const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!bgCtx) return;
    bgCtx.drawImage(backgroundImage, 0, 0, W, H);
    const bgData = bgCtx.getImageData(0, 0, W, H);

    const videoCtx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!videoCtx) return;
    videoCtx.drawImage(video, 0, 0, W, H);
    const videoData = videoCtx.getImageData(0, 0, W, H);

    const output = ctx.createImageData(W, H);
    const threshold = 128;

    // Optimized pixel loop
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
        const personValue = maskPixels[maskIdx];

        if (personValue > threshold) {
          outputPixels[outIdx] = videoPixels[outIdx];
          outputPixels[outIdx + 1] = videoPixels[outIdx + 1];
          outputPixels[outIdx + 2] = videoPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        } else {
          outputPixels[outIdx] = bgPixels[outIdx];
          outputPixels[outIdx + 1] = bgPixels[outIdx + 1];
          outputPixels[outIdx + 2] = bgPixels[outIdx + 2];
          outputPixels[outIdx + 3] = 255;
        }
      }
    }

    ctx.putImageData(output, 0, 0);

  } catch (err) {
    console.error('⚠️ Effect error, showing plain video:', err);
    ctx.clearRect(0, 0, W, H);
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
  const TARGET_FPS = 25; // Limit to 25fps for balanced performance
  const FRAME_INTERVAL = 1000 / TARGET_FPS;

  async function render(timestamp: number = 0) {
    if (!isRunning || !video || !canvas) {
      return;
    }

    // Throttle to target FPS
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
      // Check if video is ready
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0 || video.videoHeight === 0) {
        console.warn('⏳ Video not ready:', { readyState: video.readyState, width: video.videoWidth, height: video.videoHeight });
        inFlight = false;
        animationFrameId = requestAnimationFrame(render);
        return;
      }

      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
      if (!ctx) {
        return;
      }

      const shouldApplyBlur = effect.type === 'blur' && effect.value && parseInt(effect.value) > 0;
      const shouldApplyBackground = effect.type === 'background' && backgroundImage;

      if (shouldApplyBlur) {
        await applyBlurEffect(video, canvas, parseInt(effect.value));
      } else if (shouldApplyBackground) {
        console.log('🎨 Applying virtual background:', backgroundImage.src.substring(0, 50));
        await applyVirtualBackground(video, canvas, backgroundImage);
      } else {
        // No effect - just show plain video
        console.log('📹 Rendering plain video (no effects)');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
    } catch (error) {
      console.error('❌ Effect rendering error:', error);
      const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
      if (ctx && video.readyState >= 2 && video.videoWidth > 0) {
        if (canvas.width === 0 || canvas.height === 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        try {
          ctx.save();
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          ctx.restore();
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
