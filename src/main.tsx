import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// App mounted: cancel the index.html boot guard.
clearTimeout((window as unknown as { __attendixBootTimer?: number }).__attendixBootTimer);
sessionStorage.removeItem('attendix-boot-retry');
