'use strict';
const { contextBridge } = require('electron');

// Страница знает, что работает внутри приложения для Windows (например, чтобы не предлагать «установить»).
contextBridge.exposeInMainWorld('saturnDesktop', { platform: 'win32', shell: 'electron' });
