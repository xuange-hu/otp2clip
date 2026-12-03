// 控制面板独立启动入口（供 Start-Process / 开机自启使用）
import { startUiServer } from '../src/ui.js';

const port = Number(process.env.OTP2CLIP_UI_PORT) || 8765;
const { url } = await startUiServer({ port });
console.log('UI at ' + url);
setInterval(() => {}, 10000);
