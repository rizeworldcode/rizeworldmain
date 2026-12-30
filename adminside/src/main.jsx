import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.jsx'

// Global Fetch Interceptor to automatically attach adminToken and rewrite backend URLs in production
const originalFetch = window.fetch;
window.fetch = async (input, init = {}) => {
  let url = '';
  if (typeof input === 'string') {
    url = input;
  } else if (input instanceof URL) {
    url = input.href;
  } else if (input && typeof input === 'object' && 'url' in input) {
    url = input.url;
  }

  const isLocalHost = window.location.hostname === 'localhost' || 
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname.startsWith('192.168.') ||
    window.location.hostname.startsWith('10.') ||
    window.location.hostname.endsWith('.local');

  // Rewrite localhost backend URL to production backend URL when running on production host (like admin.rizeworld.in)
  if (!isLocalHost) {
    const targetBase = 'https://backend.rizeworld.in';
    if (url.includes('localhost:45000')) {
      url = url.replace(/https?:\/\/localhost:45000/g, targetBase);
      if (typeof input === 'string') {
        input = url;
      } else if (input instanceof URL) {
        input = new URL(url);
      } else if (input && typeof input === 'object' && 'url' in input) {
        if (input instanceof Request) {
          try {
            input = new Request(url, input);
          } catch (e) {
            console.warn("Could not rewrite Request URL:", e);
          }
        } else {
          try {
            Reflect.set(input, 'url', url);
          } catch (e) {
            console.warn("Could not assign URL to object:", e);
          }
        }
      }
    }
  }

  const isBackendUrl = url.startsWith('/') || url.startsWith('api/') || url.includes('/api/') || url.includes('localhost:45000') || url.includes('onrender.com');
  const isMapboxUrl = url.includes('mapbox');

  if (isBackendUrl && !isMapboxUrl) {
    const token = localStorage.getItem('adminToken');
    if (token) {
      if (!init.headers) {
        init.headers = {};
      }
      
      if (init.headers instanceof Headers) {
        if (!init.headers.has('Authorization')) {
          init.headers.set('Authorization', `Bearer ${token}`);
        }
      } else if (Array.isArray(init.headers)) {
        const hasAuth = init.headers.some(([key]) => key.toLowerCase() === 'authorization');
        if (!hasAuth) {
          init.headers.push(['Authorization', `Bearer ${token}`]);
        }
      } else {
        if (!init.headers['Authorization'] && !init.headers['authorization']) {
          init.headers = {
            ...init.headers,
            'Authorization': `Bearer ${token}`
          };
        }
      }
    }
  }
  return originalFetch(input, init);
};

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
