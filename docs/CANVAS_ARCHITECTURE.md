# Canvas System Architecture
## Complete Technical Specification for OBS-Style Scene Builder

**Last Updated:** 2025-01-18
**Status:** Architecture Complete - Ready for Implementation
**Timeline:** 6-7 weeks to MVP

---

## 🎯 EXECUTIVE SUMMARY

Building a **premium, full-featured canvas system** that combines:
- **Riverside.fm** distributed recording quality
- **Streamlabs** canvas & scene builder
- **OBS** professional workflow
- **StreamYard** multi-platform streaming

**Unique Selling Points:**
1. ✅ 3D scene transitions (Three.js) - Competitors don't have this!
2. ✅ Nested scene system - Professional workflow
3. ✅ Recording + Streaming simultaneously - All-in-one platform
4. ✅ Distributed recording + Canvas compositing - Best of both worlds

---

## 📊 ARCHITECTURE DECISIONS SUMMARY

| Decision | Choice | Rationale |
|----------|--------|-----------|
| **Rendering Engine** | PixiJS (2D) + Three.js (3D) | PixiJS for 99% of work, Three.js for premium 3D transitions |
| **Scene System** | Full Nested Scenes | Professional workflow, supports alerts/overlays as sub-scenes |
| **Source Priority** | Video → Images → Text → Alerts → Browser → Visualizers | Phased 3-stage implementation (Weeks 1-7) |
| **Interaction Model** | Hybrid (Canvas + Panels) | Direct manipulation + precise controls = best UX |
| **Performance Target** | 4-6 simultaneous streams | Covers 80% of use cases, smooth 60fps |
| **Output Strategy** | Recording + Streaming (Both) | Complete platform, maximum market reach |

---

## 🏗️ SYSTEM ARCHITECTURE

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         USER INTERFACE                          │
│  ┌────────────┬───────────────────────┬──────────────────────┐ │
│  │  Sources   │   Canvas (PixiJS)     │   Properties Panel   │ │
│  │  Panel     │   [Drag & Drop]       │   [Precise Control]  │ │
│  └────────────┴───────────────────────┴──────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                     CANVAS ENGINE (PixiJS)                      │
│  ┌──────────────┬──────────────┬──────────────┬─────────────┐  │
│  │ Scene        │ Source       │ Transform    │ Filter      │  │
│  │ Manager      │ Manager      │ Manager      │ Engine      │  │
│  └──────────────┴──────────────┴──────────────┴─────────────┘  │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐│
│  │         3D Transition Layer (Three.js)                     ││
│  │         [Activated during scene transitions]               ││
│  └────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                    VIDEO TEXTURE PIPELINE                       │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │  WebRTC Streams → Video Elements → GPU Textures          │  │
│  │  (Your existing distributed recording system)            │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                      OUTPUT PIPELINE                            │
│  ┌───────────────────────┬─────────────────────────────────┐   │
│  │  Recording Output     │   Streaming Output              │   │
│  │  (MediaRecorder API)  │   (RTMP/WHIP)                   │   │
│  │  60fps, High Quality  │   30fps, Medium Quality         │   │
│  │  ↓                    │   ↓                             │   │
│  │  .webm/.mp4 file      │   Twitch/YouTube/Facebook       │   │
│  └───────────────────────┴─────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

---

## 🎨 RENDERING ARCHITECTURE

### PixiJS Canvas Setup

```typescript
// Core canvas initialization
import * as PIXI from 'pixi.js';

class CanvasEngine {
  private app: PIXI.Application;
  private sceneContainer: PIXI.Container;
  private transitionContainer: PIXI.Container;

  constructor() {
    // Create PixiJS app (1920x1080 canvas)
    this.app = new PIXI.Application({
      width: 1920,
      height: 1080,
      backgroundColor: 0x000000,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });

    // Main scene container (all sources render here)
    this.sceneContainer = new PIXI.Container();
    this.app.stage.addChild(this.sceneContainer);

    // Transition layer (Three.js renders on top during transitions)
    this.transitionContainer = new PIXI.Container();
    this.app.stage.addChild(this.transitionContainer);

    // Start render loop (60fps)
    this.app.ticker.add(this.render.bind(this));
  }

  private render(delta: number): void {
    // Update all video textures
    this.updateVideoTextures();

    // Update nested scenes (alerts, overlays)
    this.updateNestedScenes();

    // PixiJS auto-renders the stage
  }
}
```

### Three.js 3D Transition Layer

```typescript
import * as THREE from 'three';

class TransitionEngine {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;

  constructor(canvas: HTMLCanvasElement) {
    // Three.js scene for 3D transitions
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      75,
      1920 / 1080,
      0.1,
      1000
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      alpha: true, // Transparent background
    });
  }

  // 3D Cube Flip Transition
  async cubeFlipTransition(
    fromScene: PIXI.Container,
    toScene: PIXI.Container
  ): Promise<void> {
    // Convert PixiJS scenes to Three.js textures
    const fromTexture = this.pixiToThreeTexture(fromScene);
    const toTexture = this.pixiToThreeTexture(toScene);

    // Create cube with scenes as faces
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const materials = [
      new THREE.MeshBasicMaterial({ map: fromTexture }),
      new THREE.MeshBasicMaterial({ map: toTexture }),
      // ... other faces
    ];
    const cube = new THREE.Mesh(geometry, materials);
    this.scene.add(cube);

    // Animate rotation (90 degrees over 1 second)
    await this.animateCube(cube, Math.PI / 2, 1000);

    // Cleanup
    this.scene.remove(cube);
  }
}
```

---

## 🎬 SCENE MANAGEMENT SYSTEM

### Scene Hierarchy (Nested Scenes)

```typescript
interface Scene {
  id: string;
  name: string;
  type: 'main' | 'nested';

  // Sources in this scene
  sources: Source[];

  // Nested sub-scenes (alerts, overlays)
  nestedScenes: Scene[];

  // Scene settings
  backgroundColor: string;
  transition: TransitionType;
}

interface Source {
  id: string;
  type: 'video' | 'image' | 'text' | 'browser' | 'alert' | 'visualizer';

  // Transform
  position: { x: number; y: number };
  size: { width: number; height: number };
  rotation: number;
  scale: { x: number; y: number };
  opacity: number;
  zIndex: number;

  // Source-specific data
  data: VideoSourceData | ImageSourceData | TextSourceData | ...;

  // PixiJS display object
  displayObject: PIXI.Container;
}

class SceneManager {
  private scenes: Map<string, Scene> = new Map();
  private activeSceneId: string | null = null;
  private activeNestedScenes: Set<string> = new Set();

  // Switch between main scenes (with 3D transition)
  async switchScene(
    toSceneId: string,
    transition: TransitionType = 'fade'
  ): Promise<void> {
    const fromScene = this.getActiveScene();
    const toScene = this.scenes.get(toSceneId);

    if (!toScene) throw new Error('Scene not found');

    // Execute transition
    if (transition === 'cube-flip') {
      await transitionEngine.cubeFlipTransition(
        fromScene.container,
        toScene.container
      );
    } else if (transition === 'fade') {
      await this.fadeTransition(fromScene, toScene);
    }

    this.activeSceneId = toSceneId;
  }

  // Show nested scene (overlay on top of main scene)
  showNestedScene(nestedSceneId: string, duration?: number): void {
    const nestedScene = this.findNestedScene(nestedSceneId);

    // Add to stage (on top of main scene)
    this.app.stage.addChild(nestedScene.container);
    this.activeNestedScenes.add(nestedSceneId);

    // Auto-hide after duration
    if (duration) {
      setTimeout(() => {
        this.hideNestedScene(nestedSceneId);
      }, duration);
    }
  }

  // Hide nested scene
  hideNestedScene(nestedSceneId: string): void {
    const nestedScene = this.findNestedScene(nestedSceneId);
    this.app.stage.removeChild(nestedScene.container);
    this.activeNestedScenes.delete(nestedSceneId);
  }
}
```

---

## 🎥 SOURCE TYPES IMPLEMENTATION

### Phase 1 Sources (Weeks 1-3)

#### 1. Video Capture Source

```typescript
class VideoSource implements Source {
  type = 'video';
  private videoElement: HTMLVideoElement;
  private texture: PIXI.Texture;
  private sprite: PIXI.Sprite;

  constructor(stream: MediaStream) {
    // Create video element from WebRTC stream
    this.videoElement = document.createElement('video');
    this.videoElement.srcObject = stream;
    this.videoElement.play();

    // Create PixiJS texture from video
    this.texture = PIXI.Texture.from(this.videoElement);

    // Create sprite
    this.sprite = new PIXI.Sprite(this.texture);
    this.sprite.interactive = true; // Enable drag & drop

    // Update texture every frame
    this.app.ticker.add(() => {
      this.texture.update();
    });
  }

  getDisplayObject(): PIXI.Container {
    return this.sprite;
  }
}
```

#### 2. Image Source

```typescript
class ImageSource implements Source {
  type = 'image';
  private sprite: PIXI.Sprite;

  async loadImage(url: string): Promise<void> {
    const texture = await PIXI.Texture.fromURL(url);
    this.sprite = new PIXI.Sprite(texture);
    this.sprite.interactive = true;
  }
}
```

#### 3. Text Source

```typescript
class TextSource implements Source {
  type = 'text';
  private textObject: PIXI.Text;

  constructor(text: string, style: PIXI.TextStyle) {
    this.textObject = new PIXI.Text(text, style);
    this.textObject.interactive = true;
  }

  updateText(text: string): void {
    this.textObject.text = text;
  }
}
```

#### 4. Color Source

```typescript
class ColorSource implements Source {
  type = 'color';
  private graphics: PIXI.Graphics;

  constructor(color: number, width: number, height: number) {
    this.graphics = new PIXI.Graphics();
    this.graphics.beginFill(color);
    this.graphics.drawRect(0, 0, width, height);
    this.graphics.endFill();
  }
}
```

### Phase 2 Sources (Weeks 4-5)

#### 5. Alert Widget Source (3D Animations!)

```typescript
class AlertSource implements Source {
  type = 'alert';
  private container: PIXI.Container;

  async showAlert(alertData: AlertData): Promise<void> {
    // Create alert UI (text + graphics)
    const alertBox = this.createAlertBox(alertData);
    this.container.addChild(alertBox);

    // 3D confetti animation (Three.js)
    if (alertData.effect === '3d-confetti') {
      await this.show3DConfetti();
    }

    // Auto-hide after 5 seconds
    setTimeout(() => {
      this.container.removeChild(alertBox);
    }, 5000);
  }

  private async show3DConfetti(): Promise<void> {
    // Three.js particle system overlay
    const particles = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ color: 0xff6600 })
    );

    // Animate particles falling
    // ...
  }
}
```

#### 6. Browser Source

```typescript
class BrowserSource implements Source {
  type = 'browser';
  private iframe: HTMLIFrameElement;
  private texture: PIXI.Texture;

  loadURL(url: string): void {
    this.iframe = document.createElement('iframe');
    this.iframe.src = url;

    // Use html2canvas or PixiJS HTMLTexture
    this.texture = PIXI.Texture.from(this.iframe);
  }
}
```

### Phase 3 Sources (Weeks 6-7)

#### 7. Audio Visualizer

```typescript
class AudioVisualizerSource implements Source {
  type = 'visualizer';
  private graphics: PIXI.Graphics;
  private analyser: AnalyserNode;

  constructor(audioStream: MediaStream) {
    // Web Audio API
    const audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(audioStream);
    this.analyser = audioContext.createAnalyser();
    source.connect(this.analyser);

    // Draw visualizer
    this.app.ticker.add(() => {
      this.drawSpectrum();
    });
  }

  private drawSpectrum(): void {
    const dataArray = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(dataArray);

    // Draw bars with PixiJS
    this.graphics.clear();
    dataArray.forEach((value, i) => {
      const barHeight = (value / 255) * 200;
      this.graphics.beginFill(0xff6600);
      this.graphics.drawRect(i * 10, 200 - barHeight, 8, barHeight);
      this.graphics.endFill();
    });
  }
}
```

---

## 🖱️ INTERACTION SYSTEM (Hybrid Model)

### Drag & Drop (PixiJS InteractionManager)

```typescript
class InteractionManager {
  private selectedSource: Source | null = null;

  enableDragDrop(source: Source): void {
    const displayObject = source.getDisplayObject();

    // Make interactive
    displayObject.interactive = true;
    displayObject.buttonMode = true;

    // Drag events
    displayObject.on('pointerdown', (e) => this.onDragStart(e, source));
    displayObject.on('pointermove', (e) => this.onDragMove(e, source));
    displayObject.on('pointerup', (e) => this.onDragEnd(e, source));

    // Selection
    displayObject.on('pointerdown', () => {
      this.selectSource(source);
    });
  }

  private onDragStart(e: PIXI.InteractionEvent, source: Source): void {
    this.isDragging = true;
    this.dragOffset = {
      x: e.data.global.x - source.position.x,
      y: e.data.global.y - source.position.y,
    };
  }

  private onDragMove(e: PIXI.InteractionEvent, source: Source): void {
    if (!this.isDragging) return;

    source.position.x = e.data.global.x - this.dragOffset.x;
    source.position.y = e.data.global.y - this.dragOffset.y;

    // Update properties panel (React state)
    this.updatePropertiesPanel(source);
  }
}
```

### Resize Handles

```typescript
class ResizeManager {
  addResizeHandles(source: Source): void {
    const handles = ['nw', 'ne', 'sw', 'se']; // corners

    handles.forEach(position => {
      const handle = new PIXI.Graphics();
      handle.beginFill(0x0099ff);
      handle.drawCircle(0, 0, 8);
      handle.endFill();
      handle.interactive = true;

      handle.on('pointerdown', (e) => {
        this.startResize(e, source, position);
      });

      this.placeHandle(handle, source, position);
    });
  }
}
```

### Properties Panel (React)

```tsx
// React component for precise control
function PropertiesPanel({ selectedSource }: Props) {
  return (
    <div className="properties-panel">
      <h3>Properties</h3>

      <div className="property-group">
        <label>Position</label>
        <input
          type="number"
          value={selectedSource.position.x}
          onChange={(e) => updateSourcePosition('x', e.target.value)}
        />
        <input
          type="number"
          value={selectedSource.position.y}
          onChange={(e) => updateSourcePosition('y', e.target.value)}
        />
      </div>

      <div className="property-group">
        <label>Size</label>
        <input
          type="number"
          value={selectedSource.size.width}
          onChange={(e) => updateSourceSize('width', e.target.value)}
        />
        <input
          type="number"
          value={selectedSource.size.height}
          onChange={(e) => updateSourceSize('height', e.target.value)}
        />
      </div>

      <div className="property-group">
        <label>Opacity</label>
        <input
          type="range"
          min="0"
          max="100"
          value={selectedSource.opacity * 100}
          onChange={(e) => updateSourceOpacity(e.target.value / 100)}
        />
      </div>
    </div>
  );
}
```

---

## 🚀 PERFORMANCE OPTIMIZATION (4-6 Streams)

### Video Texture Pooling

```typescript
class VideoTexturePool {
  private pool: PIXI.Texture[] = [];
  private maxTextures = 6; // Target: 4-6 streams

  getTexture(video: HTMLVideoElement): PIXI.Texture {
    // Reuse existing texture if available
    if (this.pool.length > 0) {
      const texture = this.pool.pop()!;
      texture.baseTexture.resource.source = video;
      return texture;
    }

    // Create new texture (up to max)
    if (this.activeTextures < this.maxTextures) {
      return PIXI.Texture.from(video);
    }

    throw new Error('Maximum video streams reached (6)');
  }

  releaseTexture(texture: PIXI.Texture): void {
    this.pool.push(texture);
  }
}
```

### Render Culling (Only render visible sources)

```typescript
class RenderOptimizer {
  private viewport = { x: 0, y: 0, width: 1920, height: 1080 };

  cullOffscreenSources(sources: Source[]): Source[] {
    return sources.filter(source => {
      // Check if source is in viewport
      return this.isInViewport(source);
    });
  }

  private isInViewport(source: Source): boolean {
    const bounds = source.getDisplayObject().getBounds();

    return (
      bounds.x + bounds.width > this.viewport.x &&
      bounds.x < this.viewport.x + this.viewport.width &&
      bounds.y + bounds.height > this.viewport.y &&
      bounds.y < this.viewport.y + this.viewport.height
    );
  }
}
```

### Memory Management

```typescript
class MemoryManager {
  // Unload unused scenes
  unloadInactiveScenes(): void {
    this.scenes.forEach((scene, id) => {
      if (id !== this.activeSceneId) {
        scene.sources.forEach(source => {
          if (source.type === 'video') {
            // Stop video element (free memory)
            source.videoElement.pause();
            source.videoElement.srcObject = null;
          }
        });
      }
    });
  }

  // Texture compression
  compressTextures(): void {
    // Use lower resolution for small sources
    this.sources.forEach(source => {
      if (source.size.width < 200) {
        source.texture.baseTexture.setSize(
          source.size.width / 2,
          source.size.height / 2
        );
      }
    });
  }
}
```

---

## 📹 OUTPUT PIPELINE (Recording + Streaming)

### Dual Output System

```typescript
class OutputManager {
  private recorder: MediaRecorder;
  private rtmpStreamer: RTMPStreamer;

  async startBothOutputs(canvas: HTMLCanvasElement): Promise<void> {
    // Capture canvas as MediaStream
    const baseStream = canvas.captureStream(60); // 60fps base

    // Fork stream for dual output
    const recordingStream = baseStream.clone();
    const streamingStream = baseStream.clone();

    // Start recording (high quality)
    await this.startRecording(recordingStream);

    // Start streaming (optimized quality)
    await this.startStreaming(streamingStream);
  }

  private async startRecording(stream: MediaStream): Promise<void> {
    this.recorder = new MediaRecorder(stream, {
      mimeType: 'video/webm;codecs=vp9',
      videoBitsPerSecond: 10000000, // 10 Mbps (high quality)
    });

    const chunks: Blob[] = [];

    this.recorder.ondataavailable = (e) => {
      chunks.push(e.data);
    };

    this.recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      this.uploadRecording(blob);
    };

    this.recorder.start(10000); // 10-second chunks
  }

  private async startStreaming(stream: MediaStream): Promise<void> {
    // Option 1: Browser-based RTMP (via WebRTC → Server → RTMP)
    const whipClient = new WHIPClient({
      url: 'https://your-rtmp-server.com/whip',
    });

    await whipClient.publish(stream);

    // Option 2: FFmpeg.wasm (client-side encoding - more CPU intensive)
    /*
    const ffmpeg = createFFmpeg({ log: true });
    await ffmpeg.load();

    await ffmpeg.run(
      '-i', 'canvas-stream',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-b:v', '5000k', // 5 Mbps
      '-maxrate', '5000k',
      '-bufsize', '10000k',
      '-f', 'flv',
      'rtmp://live.twitch.tv/app/YOUR_STREAM_KEY'
    );
    */
  }
}
```

### RTMP Streaming Infrastructure

```
┌─────────────────────────────────────────────────────────────┐
│                    Client (Browser)                         │
│  ┌───────────────────────────────────────────────────────┐ │
│  │  Canvas (PixiJS) → captureStream() → MediaStream     │ │
│  │  ↓                                                    │ │
│  │  WHIP Client (WebRTC)                                │ │
│  └───────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
                            │ (WebRTC)
                            ▼
┌─────────────────────────────────────────────────────────────┐
│                  Your RTMP Server (MediaMTX)                │
│  ┌───────────────────────────────────────────────────────┐ │
│  │  WHIP Ingress → Transcode → RTMP Egress              │ │
│  │  (Receive WebRTC) → (Re-encode) → (Push RTMP)        │ │
│  └───────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
                            │ (RTMP)
                            ▼
┌─────────────────────────────────────────────────────────────┐
│              Streaming Platforms (Multi-stream)             │
│  ┌──────────┬──────────┬──────────┬──────────┬──────────┐  │
│  │ Twitch   │ YouTube  │ Facebook │ TikTok   │ Twitter  │  │
│  └──────────┴──────────┴──────────┴──────────┴──────────┘  │
└─────────────────────────────────────────────────────────────┘
```

**Backend Requirements:**
- MediaMTX server (already have this!)
- RTMP restreaming service (Restream.io API or custom)
- Load balancing (for multiple simultaneous streamers)

---

## 📁 FILE STRUCTURE

```
frontend/
├── lib/
│   ├── canvas/
│   │   ├── CanvasEngine.ts              // Main PixiJS setup
│   │   ├── SceneManager.ts              // Scene switching + nesting
│   │   ├── TransitionEngine.ts          // Three.js 3D transitions
│   │   ├── InteractionManager.ts        // Drag & drop
│   │   ├── ResizeManager.ts             // Resize handles
│   │   ├── RenderOptimizer.ts           // Performance
│   │   ├── OutputManager.ts             // Recording + streaming
│   │   │
│   │   ├── sources/
│   │   │   ├── BaseSource.ts            // Abstract source class
│   │   │   ├── VideoSource.ts           // Webcam, screen share
│   │   │   ├── ImageSource.ts           // Static images
│   │   │   ├── TextSource.ts            // Text layers
│   │   │   ├── ColorSource.ts           // Backgrounds
│   │   │   ├── AlertSource.ts           // Alerts (Phase 2)
│   │   │   ├── BrowserSource.ts         // Browser widgets (Phase 2)
│   │   │   └── AudioVisualizerSource.ts // Visualizers (Phase 3)
│   │   │
│   │   ├── transitions/
│   │   │   ├── FadeTransition.ts        // 2D fade
│   │   │   ├── CubeFlipTransition.ts    // 3D cube flip
│   │   │   ├── ZoomTransition.ts        // 3D zoom
│   │   │   └── RotateTransition.ts      // 3D rotate
│   │   │
│   │   └── utils/
│   │       ├── VideoTexturePool.ts      // Texture management
│   │       ├── MemoryManager.ts         // Memory optimization
│   │       └── PerformanceMonitor.ts    // FPS tracking
│   │
│   ├── streaming/
│   │   ├── RTMPStreamer.ts              // RTMP output
│   │   └── WHIPClient.ts                // WebRTC → RTMP bridge
│   │
│   └── recording/
│       └── (existing files)
│
├── components/
│   ├── canvas/
│   │   ├── CanvasView.tsx               // Main canvas component
│   │   ├── SourcesPanel.tsx             // Left panel (sources list)
│   │   ├── PropertiesPanel.tsx          // Right panel (properties)
│   │   ├── ScenesPanel.tsx              // Bottom panel (scenes)
│   │   ├── AddSourceModal.tsx           // Add source dialog
│   │   └── SceneSettingsModal.tsx       // Scene config
│   │
│   └── studio/
│       └── (existing components)
│
└── contexts/
    ├── CanvasContext.tsx                // Canvas state management
    └── (existing contexts)
```

---

## 📅 IMPLEMENTATION TIMELINE

### Week 1: Foundation
- [x] Architecture complete ✅
- [ ] Setup PixiJS + Three.js
- [ ] Create CanvasEngine class
- [ ] Implement basic scene rendering
- [ ] Video texture integration (connect to existing WebRTC)

### Week 2: Core Sources (Phase 1)
- [ ] VideoSource (webcam, screen share)
- [ ] ImageSource (logos, overlays)
- [ ] TextSource (labels, titles)
- [ ] ColorSource (backgrounds)
- [ ] Basic UI (CanvasView component)

### Week 3: Interaction System
- [ ] Drag & drop (InteractionManager)
- [ ] Resize handles
- [ ] Selection system
- [ ] SourcesPanel (React)
- [ ] PropertiesPanel (React)

### Week 4: Scene System
- [ ] SceneManager (multi-scene support)
- [ ] Scene switching logic
- [ ] Nested scene system
- [ ] ScenesPanel UI
- [ ] Scene templates

### Week 5: Premium Sources (Phase 2)
- [ ] AlertSource (donation alerts)
- [ ] BrowserSource (web widgets)
- [ ] MediaSource (video files)
- [ ] Alert API integration (StreamElements, StreamLabs)

### Week 6: 3D Transitions
- [ ] TransitionEngine (Three.js)
- [ ] CubeFlipTransition
- [ ] ZoomTransition
- [ ] RotateTransition
- [ ] Transition UI controls

### Week 7: Output System
- [ ] Recording output (MediaRecorder)
- [ ] RTMP streaming (WHIPClient)
- [ ] Dual output manager
- [ ] Multi-platform streaming
- [ ] Quality settings

### Week 8: Polish & Testing
- [ ] Performance optimization
- [ ] Audio visualizers (Phase 3)
- [ ] Streaming widgets (Phase 3)
- [ ] Bug fixes
- [ ] User testing

---

## 🔗 INTEGRATION WITH EXISTING CODE

### Connect Canvas to WebRTC Streams

```typescript
// In CanvasEngine.ts
import { useResilientStudio } from '@/contexts/ResilientStudioContext';

class CanvasEngine {
  connectWebRTCStreams() {
    const { localStream, participants } = useResilientStudio();

    // Add local camera to canvas
    if (localStream) {
      const cameraSource = new VideoSource(localStream);
      this.addSource(cameraSource);
    }

    // Add participant streams
    participants.forEach(participant => {
      if (participant.stream) {
        const guestSource = new VideoSource(participant.stream);
        this.addSource(guestSource);
      }

      if (participant.screenStream) {
        const screenSource = new VideoSource(participant.screenStream);
        this.addSource(screenSource);
      }
    });
  }
}
```

### Connect Canvas Output to Recording System

```typescript
// In OutputManager.ts
import { useRecording } from '@/contexts/RecordingContext';

class OutputManager {
  async startRecording() {
    const canvasStream = this.canvas.captureStream(60);

    // Use existing distributed recording system
    const { startRecording } = useRecording();
    await startRecording({
      canvasStream, // Canvas composite
      individualStreams: [], // Still record individual tracks
      recordingMode: 'canvas', // New mode!
    });
  }
}
```

---

## ⚡ PERFORMANCE BENCHMARKS

### Target Metrics (4-6 Streams)

| Metric | Target | Acceptable | Unacceptable |
|--------|--------|------------|--------------|
| **FPS** | 60fps | 50-60fps | < 50fps |
| **Frame Drop Rate** | < 1% | < 5% | > 5% |
| **Memory Usage** | < 500MB | < 1GB | > 1GB |
| **CPU Usage** | < 30% | < 50% | > 50% |
| **GPU Usage** | < 40% | < 60% | > 60% |
| **Canvas Render Time** | < 10ms | < 16ms (60fps) | > 16ms |

### Performance Monitoring

```typescript
class PerformanceMonitor {
  private fps = 0;
  private frameDrops = 0;

  monitor() {
    const stats = {
      fps: this.app.ticker.FPS,
      memory: (performance as any).memory?.usedJSHeapSize,
      renderTime: this.measureRenderTime(),
    };

    // Warn if performance degrading
    if (stats.fps < 50) {
      console.warn('⚠️ FPS below 50, consider reducing sources');
    }

    // Adaptive quality
    if (stats.fps < 45) {
      this.reduceQuality();
    }
  }
}
```

---

## 🧪 TESTING STRATEGY

### Unit Tests
- [ ] Scene switching logic
- [ ] Source transform calculations
- [ ] Texture pooling
- [ ] Memory management

### Integration Tests
- [ ] WebRTC stream → Canvas pipeline
- [ ] Canvas → Recording output
- [ ] Canvas → RTMP streaming
- [ ] Multi-scene workflow

### Performance Tests
- [ ] 6 simultaneous video streams
- [ ] Scene switching latency
- [ ] Memory leak detection
- [ ] 60fps maintenance

### User Acceptance Tests
- [ ] Drag & drop sources
- [ ] Resize sources
- [ ] Switch scenes
- [ ] Add alerts
- [ ] Record + stream simultaneously

---

## 🚀 DEPLOYMENT CHECKLIST

### Phase 1 (MVP - Week 7)
- [ ] Core canvas system functional
- [ ] 4 source types (video, image, text, color)
- [ ] Basic scene switching
- [ ] Recording output working
- [ ] Deploy to staging

### Phase 2 (Premium - Week 8)
- [ ] Alert system integrated
- [ ] Browser sources working
- [ ] 3D transitions functional
- [ ] RTMP streaming live
- [ ] Deploy to production (beta)

### Phase 3 (Polish - Week 9+)
- [ ] Audio visualizers
- [ ] Streaming widgets
- [ ] Performance optimized
- [ ] Full Streamlabs parity
- [ ] Public launch

---

## 💰 BUSINESS MODEL IMPLICATIONS

### Pricing Tiers (Based on Canvas Features)

**Free Tier:**
- 2 video streams max
- Basic sources (video, image, text)
- 2D transitions only
- Recording only (no streaming)

**Pro Tier ($19/month):**
- 6 video streams max ✅ (your target!)
- All source types (alerts, browser, visualizers)
- 3D transitions ✅
- Recording + Streaming ✅
- Multi-platform streaming (2 platforms)

**Enterprise Tier ($99/month):**
- 12 video streams max
- Priority RTMP servers
- Multi-platform streaming (unlimited)
- Custom branding (remove watermark)
- Advanced analytics

---

## 🎓 LEARNING RESOURCES

**PixiJS:**
- Official docs: https://pixijs.download/release/docs/index.html
- Video textures: https://pixijs.io/examples/#/textures/video.js
- React integration: https://github.com/pixijs/pixi-react

**Three.js:**
- Official docs: https://threejs.org/docs/
- Texture transitions: https://tympanus.net/codrops/2019/10/14/how-to-create-a-fake-3d-image-effect-with-webgl/
- PixiJS + Three.js: https://medium.com/@luruke/simple-postprocessing-in-three-js-91936ecadfb

**RTMP Streaming:**
- MediaMTX WHIP: https://github.com/bluenviron/mediamtx
- Restream.io API: https://developers.restream.io/
- FFmpeg.wasm: https://github.com/ffmpegwasm/ffmpeg.wasm

---

## ✅ NEXT STEPS

1. **Review this architecture** - Any questions or changes?
2. **Setup development environment** - Install PixiJS, Three.js
3. **Start Week 1 tasks** - CanvasEngine foundation
4. **Create feature branch** - `feature/canvas-system`
5. **Begin implementation!** 🚀

---

## 📝 NOTES

**Integration with Existing Features:**
- ✅ WebRTC streams (already working) → Canvas video sources
- ✅ Distributed recording (already working) → Canvas output recording
- ✅ MediaMTX (already have) → RTMP streaming server
- ✅ Socket.io (already have) → Scene sync across participants

**Key Differentiators vs Competitors:**
- 🔥 3D scene transitions (Three.js) - **UNIQUE!**
- 🔥 Nested scenes (professional workflow) - **BETTER THAN STREAMLABS!**
- 🔥 Recording + Streaming simultaneously - **ALL-IN-ONE!**
- 🔥 Distributed recording + Canvas compositing - **BEST QUALITY!**

**Potential Challenges:**
- ⚠️ RTMP infrastructure costs (bandwidth)
- ⚠️ Browser performance on low-end devices
- ⚠️ Three.js learning curve (2-3 days)
- ⚠️ Testing complexity (many combinations)

**Mitigation:**
- Start with recording (cheap), add streaming later
- Adaptive quality (lower res for small sources)
- Use Three.js examples/templates
- Automated testing + user beta testing

---

**ARCHITECTURE STATUS: ✅ COMPLETE - READY TO BUILD!**

Total estimated time: **6-7 weeks to full MVP** (recording + streaming + 3D + nested scenes)

Let's ship this! 🚀
