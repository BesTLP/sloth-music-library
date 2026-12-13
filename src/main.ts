import './ui/styles.css';
import { SlothLibraryApp } from './ui/app';

const stageEl = document.getElementById('stage')!;
const uiRoot = document.getElementById('ui-root')!;

const app = new SlothLibraryApp(stageEl, uiRoot);
app.mount().catch((err) => {
  console.error('Failed to mount Sloth Music Studio 3D Library:', err);
  const txt = document.getElementById('loader-text');
  if (txt) txt.textContent = `初始化失败：${String(err)}`;
});
