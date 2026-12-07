import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    // Element Plus 按需自动导入
    AutoImport({
      resolvers: [ElementPlusResolver()],
    }),
    Components({
      resolvers: [ElementPlusResolver()],
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // 同时监听 IPv4/IPv6，便于内网穿透工具从外部接入
    host: '0.0.0.0',
    // 允许通过隧道域名（如 *.trycloudflare.com）访问，否则 Vite 会报 "Blocked request"
    allowedHosts: true,
    port: 5173,
    // 开发环境代理到后端，统一 /api 前缀（与后端 setGlobalPrefix('api') 对齐）
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        // 保留浏览器原始 Host：/api/public-config 用它推断「插件该连哪个地址」，
        // 改成 true 会把 Host 变成 localhost，同事端就会拿到 localhost:4000
        changeOrigin: false,
      },
      '/uploads': {
        target: 'http://localhost:4000',
        // 保留浏览器原始 Host：/api/public-config 用它推断「插件该连哪个地址」，
        // 改成 true 会把 Host 变成 localhost，同事端就会拿到 localhost:4000
        changeOrigin: false,
      },
    },
  },
  // vite preview（生产构建预览）默认不继承 server 配置，代理与端口单独声明
  preview: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        // 保留浏览器原始 Host：/api/public-config 用它推断「插件该连哪个地址」，
        // 改成 true 会把 Host 变成 localhost，同事端就会拿到 localhost:4000
        changeOrigin: false,
      },
      '/uploads': {
        target: 'http://localhost:4000',
        // 保留浏览器原始 Host：/api/public-config 用它推断「插件该连哪个地址」，
        // 改成 true 会把 Host 变成 localhost，同事端就会拿到 localhost:4000
        changeOrigin: false,
      },
    },
  },
});
