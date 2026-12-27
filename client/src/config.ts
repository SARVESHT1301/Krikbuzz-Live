export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export const WS_BASE_URL =
  (import.meta.env.VITE_WS_URL || '').replace(/\/$/, '') ||
  `${typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${
    typeof window !== 'undefined' ? window.location.host : 'localhost:3000'
  }/ws`;
