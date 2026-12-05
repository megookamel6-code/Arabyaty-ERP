import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ root:'.', envDir:'../..', plugins:[react()], server:{port:5173}, build:{rollupOptions:{output:{manualChunks:{'vendor-react':['react','react-dom'],'vendor-icons':['lucide-react']}}}} });
