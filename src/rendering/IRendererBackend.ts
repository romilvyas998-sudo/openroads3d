import type * as THREE from 'three';

export interface RendererCapabilitiesInfo {
  backendName: 'WebGL 2' | 'WebGPU (Experimental)';
  supportsWebGPU: boolean;
  maxAnisotropy: number;
  glContext: WebGL2RenderingContext | WebGLRenderingContext | null;
}

export interface IRendererBackend {
  readonly name: 'WebGL 2' | 'WebGPU (Experimental)';
  readonly renderer: THREE.WebGLRenderer;
  readonly capabilities: RendererCapabilitiesInfo;
  resize(width: number, height: number, pixelRatio: number): void;
  setShadowQuality(mapSize: number): void;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  compile(scene: THREE.Scene, camera: THREE.Camera): void;
  getRenderInfo(): {
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
  };
  onContextLost(cb: () => void): void;
  onContextRestored(cb: () => void): void;
  dispose(): void;
}
