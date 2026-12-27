import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { installMediaOptimizations } from './lib/mediaPerformance'
import './index.css'

installMediaOptimizations();
createRoot(document.getElementById("root")!).render(<App />);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(() => console.log('Service Worker Registered'))
      .catch((err) => console.log('SW registration failed', err));
  });
}
