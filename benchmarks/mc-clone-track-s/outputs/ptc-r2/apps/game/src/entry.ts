// 页面入口路由：index.html 默认进入主游戏，带地形调试参数时加载真实地形模式。

const params = new URLSearchParams(window.location.search);
const terrainMode = params.get('terrain') === '1' || params.get('parity') === '1' || params.get('showcase') === '1';
if (terrainMode) void import('./terrain-mode');
else void import('./main');
