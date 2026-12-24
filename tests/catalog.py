"""Catalog routing, with synthetic audio and simulated provider outcomes in Chromium."""
import os
import wave
from io import BytesIO
from playwright.sync_api import sync_playwright
root = os.getenv('PULSE_TEST_URL','http://127.0.0.1:3111')
tracks = [
    dict(id='dz_1038552', title='Nutshell', artist='Alice in Chains', album='Jar Of Flies', duration=256, source='deezer'),
    dict(id='it_901', title='Second test', artist='Fixture', duration=48, source='itunes'),
    dict(id='au_sample', title='First test', artist='Fixture', duration=48, source='audius',isFullAudio=True),
]
data = BytesIO()
with wave.open(data,'wb') as f:
    f.setparams((1,1,8000,0,'NONE','uncompressed'))
    f.writeframes(bytes([128]) * 8000 * 48)
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('PULSE_CHROMIUM'),args=['--disable-dev-shm-usage'])
    page = browser.new_page(viewport={'width':1366,'height':768},service_workers='block')
    page.set_default_timeout(14500)
    errors, requests, held = [], [], []
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.on('request',lambda r: requests.append(r.url.split('?')[0]))
    page.route('**/api/search?*',lambda r:r.fulfill(json={'tracks':tracks,'albums':[],'artists':[],'indieTracks':[],'radio':[]}))
    page.route('https://api.audius.co/v1/tracks/*/stream',lambda r:r.fulfill(content_type='audio/wav',body=data.getvalue()))
    result = 404
    def check(r):
        assert 'warm=1' in r.request.url
        if result == 0:
            held.append(r)
        elif 'it_901' in r.request.url:
            r.fulfill(json={'ok':True,'audioId':'au_second'})
        else:
            r.fulfill(status=result,body='')
    page.route('**/api/stream/**',check)
    page.goto(root+'/search?q=Nutshell',wait_until='domcontentloaded')
    page.get_by_text('First test',exact=True).first.click()
    page.wait_for_function("document.querySelector('audio').currentTime>0.2")
    song=page.get_by_text('Nutshell',exact=True).first
    song.click()
    page.get_by_text('Полное аудио в Pulse не найдено.',exact=True).wait_for()
    assert page.get_by_text('Открыть в YouTube ↗').get_attribute('href')=='https://www.youtube.com/watch?v=G23iLGhh9lo'
    assert page.evaluate("!document.querySelector('audio').paused && navigator.mediaSession.metadata.title==='First test'")
    assert not page.locator('[role=dialog]').count()
    print('PASS unavailable recording preserves current playback, external link only')
    for w in [320,375,430,1366]:
        page.set_viewport_size({'width':w,'height':768})
        assert page.evaluate('document.documentElement.scrollWidth')<=w,w
    result=503
    page.get_by_text('Проверить снова').click()
    page.get_by_text('Не удалось проверить источник аудио.').wait_for()
    result=0
    song.click()
    page.get_by_text('Ищем полную студийную запись…').wait_for()
    result=200
    page.get_by_text('Second test',exact=True).first.click()
    page.wait_for_function("navigator.mediaSession.metadata.title==='Second test' && document.querySelector('audio').currentTime>0.25")
    assert held
    held[0].fulfill(json={'ok':True,'audioId':'au_late'})
    page.wait_for_timeout(350)
    assert page.evaluate("navigator.mediaSession.metadata.title==='Second test' && !document.querySelector('audio').paused")
    assert not any('youtube.com/' in url for url in requests)
    assert not errors,errors
    print('PASS outage, responsive layout, secondary audio, stale response, no video autoplay')
    browser.close()
