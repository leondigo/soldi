import { mount } from 'svelte';
import './styles/menefreghista.css';
import './app.css';
import App from './App.svelte';
import { markFallbackFont } from './lib/font';

markFallbackFont();

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
