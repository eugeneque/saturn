'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMicUsers, classify } = require('../src/meetingdetect.js');
const { classifySource, sourceName } = require('../src/media.js');

const REG = String.raw`
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone
    Value    REG_SZ    Allow

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\C:#Users#a#AppData#Roaming#Zoom#bin#Zoom.exe
    Value    REG_SZ    Allow
    LastUsedTimeStart    REG_QWORD    0x1dc1
    LastUsedTimeStop    REG_QWORD    0x0

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\C:#Program Files#Google#Chrome#Application#chrome.exe
    LastUsedTimeStart    REG_QWORD    0x1dc2
    LastUsedTimeStop    REG_QWORD    0x1dc3
`;

test('реестр: микрофон открыт только у приложения с LastUsedTimeStop = 0', () => {
  const users = parseMicUsers(REG);
  assert.deepEqual(users.map((u) => u.exe), ['zoom.exe']);
});

test('звонок в приложении и во вкладке браузера', () => {
  assert.equal(classify([{ exe: 'zoom.exe', key: 'C:#Zoom#Zoom.exe' }]).app.id, 'zoom');
  const chrome = [{ exe: 'chrome.exe', key: 'C:#chrome.exe' }];
  assert.equal(classify(chrome), null);
  assert.equal(classify(chrome, [{ exe: 'chrome.exe', title: 'Телемост — Google Chrome' }]).app.id, 'telemost');
  assert.equal(classify(chrome, [{ exe: 'chrome.exe', title: 'Новости' }]), null);
});

test('плеер: музыка, видео, источники', () => {
  assert.equal(classifySource('Spotify.exe'), 'music');
  assert.equal(classifySource('chrome.exe', 'Забавное видео'), 'video');
  assert.equal(classifySource('msedge.exe', 'Трек — YouTube Music'), 'music');
  assert.equal(classifySource('vlc.exe'), 'video');
  assert.equal(sourceName('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify'), 'Spotify');
});
