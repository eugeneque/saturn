#!/usr/bin/env python3
"""Fail publication unless the feed describes the exact signed application/archive."""
import base64
import pathlib
import plistlib
import sys
import urllib.parse
import xml.etree.ElementTree as ET


def verify(feed, app, archive, previous=None):
    ns = {'s': 'http://www.andymatuschak.org/xml-namespaces/sparkle'}
    info = plistlib.loads(pathlib.Path(app, 'Contents/Info.plist').read_bytes())
    item = ET.parse(feed).find('channel/item')
    assert item is not None, 'Empty update feed'
    build = item.findtext('s:version', namespaces=ns)
    assert build == info['CFBundleVersion'], 'Feed does not describe this build'
    assert item.findtext('s:shortVersionString', namespaces=ns) == info['CFBundleShortVersionString']
    enclosure = item.find('enclosure')
    assert enclosure is not None
    assert len(base64.b64decode(enclosure.get('{'+ns['s']+'}edSignature', ''), validate=True)) == 64, 'Missing EdDSA signature'
    assert int(enclosure.get('length', '0')) == pathlib.Path(archive).stat().st_size, 'Archive length mismatch'
    url = urllib.parse.urlparse(enclosure.get('url', ''))
    feed_url = urllib.parse.urlparse(info['SUFeedURL'])
    assert url.scheme == 'https' and url.netloc == feed_url.netloc, 'Wrong download origin'
    assert pathlib.PurePosixPath(urllib.parse.unquote(url.path)).name == pathlib.Path(archive).name
    assert len(info.get('SaturnSourceRevision', '')) == 40, 'Missing source revision'
    if previous and pathlib.Path(previous).exists():
        builds = ET.parse(previous).findall('channel/item/s:version', ns)
        assert all(int(build) > int(old.text) for old in builds), 'Build must be newer than the published feed'
    return enclosure.get('{'+ns['s']+'}edSignature')


if __name__ == '__main__':
    print(verify(*sys.argv[1:]))
