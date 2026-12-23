import './ui/styles/main.css';
import { GameApp } from './app/GameApp';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  const loadingScreen = document.getElementById('loading-screen');
  const loadingStage = document.getElementById('loading-stage');
  const loadingProgress = document.getElementById('loading-progress');
  const startBtn = document.getElementById('start-btn');
  const errorOverlay = document.getElementById('error-overlay');
  const errorTitle = document.getElementById('error-title');
  const errorMsg = document.getElementById('error-message');
  const reloadBtn = document.getElementById('error-reload-btn');

  reloadBtn?.addEventListener('click', () => window.location.reload());

  if (!canvas || !uiRoot) return;

  const setProgress = (pct: number, label: string) => {
    if (loadingProgress) loadingProgress.style.width = `${pct}%`;
    if (loadingStage) loadingStage.textContent = label;
  };

  try {
    const app = new GameApp(canvas, uiRoot);
    await app.init(setProgress);

    startBtn?.classList.remove('hidden');
    if (loadingStage) loadingStage.textContent = 'Engine ready';

    startBtn?.addEventListener('click', () => {
      app.onUserStart();
      loadingScreen?.classList.add('fade-out');
      window.setTimeout(() => loadingScreen?.classList.add('hidden'), 460);
    });
  } catch (err) {
    console.error('OpenRoads3D failed to initialize:', err);
    if (errorTitle) errorTitle.textContent = 'Failed to Start OpenRoads3D';
    if (errorMsg) {
      errorMsg.textContent =
        err instanceof Error
          ? err.message
          : 'WebGL 2 or physics initialization failed. Please reload in a supported browser.';
    }
    errorOverlay?.classList.remove('hidden');
    loadingScreen?.classList.add('hidden');
  }
}

void bootstrap();
