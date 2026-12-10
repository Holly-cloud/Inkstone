const status = document.getElementById('status');
const button = document.getElementById('send');
const code = location.hash.slice(1);
const raw = localStorage.getItem('zhijian-workbench-v1');
if (!/^[a-f\d]{48}$/u.test(code)) status.textContent = '迁移链接无效。请从 Inkstone 桌面版重新发起。';
else if (!raw) status.textContent = '当前浏览器在这个地址上没有旧作品。请用原来写作时的浏览器和用户配置打开本页，或返回桌面版换用旧预览地址。';
else {
  status.textContent = '已找到旧工作区。点击按钮后才会复制。';
  button.disabled = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const result = await fetch('/zhijian-transfer', { method: 'POST', headers: { 'X-Zhijian-Pair': code, 'Content-Type': 'application/json' }, body: raw });
      status.textContent = await result.text();
      if (!result.ok) button.disabled = false;
    } catch { status.textContent = '无法传输，迁移可能已关闭。请回到桌面版重试。'; }
  });
}
