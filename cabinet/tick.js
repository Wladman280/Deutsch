// Таймер в отдельном потоке: в свёрнутом окне браузер не замедляет его так, как обычный.
onmessage = function (e) { setInterval(function () { postMessage(0); }, e.data); };
