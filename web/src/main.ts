import { createApp } from 'vue';
import { createPinia } from 'pinia';
import * as ElementPlusIconsVue from '@element-plus/icons-vue';
import App from './App.vue';
import router from './router';
import 'element-plus/dist/index.css';
import './styles/main.scss';

/**
 * 把后端地址写进页面，供 1688 采集插件自动读取。
 *
 * 插件打开时会在当前标签页里找 `<meta name="fullstackseed-api">`，
 * 找到就直接用它当接口地址，同事换 IP / 换域名后不用再去插件选项里手改。
 * 取不到也不影响页面本身——只是插件需要手填。
 */
async function exposeApiBase() {
  try {
    const response = await fetch('/api/public-config', { cache: 'no-store' });
    const payload = await response.json();
    const data = payload?.data ?? payload;
    const apiBaseUrl = String(data?.apiBaseUrl ?? '').trim();
    if (!apiBaseUrl) return;
    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="fullstackseed-api"]',
    );
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'fullstackseed-api';
      document.head.appendChild(meta);
    }
    meta.content = apiBaseUrl;
  } catch {
    // 后端没起来时静默失败，页面照常渲染
  }
}

void exposeApiBase();

const app = createApp(App);

// 全局注册 Element Plus 图标
for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component);
}

app.use(createPinia());
app.use(router);

app.mount('#app');

