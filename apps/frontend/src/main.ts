import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router';
import './styles/main.css';

if (location.pathname !== '/' && location.pathname !== '/index.html') {
  createApp(App).use(createPinia()).use(router).mount('#app');
}
