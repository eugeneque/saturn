import base64
import importlib.util
import pathlib
import plistlib
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('verify_update', pathlib.Path(__file__).parents[1] / 'verify-update.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.app = self.root / 'Artifact.app'
        (self.app / 'Contents').mkdir(parents=True)
        info = dict(CFBundleVersion='20261101230000', CFBundleShortVersionString='0.2.3',
                    SUFeedURL='https://example.com/download/appcast.xml', SaturnSourceRevision='a'*40)
        (self.app / 'Contents/Info.plist').write_bytes(plistlib.dumps(info))
        self.archive = self.root / 'Saturn.dmg'
        self.archive.write_bytes(b'archive')
        self.xml = '<rss xmlns:s="http://www.andymatuschak.org/xml-namespaces/sparkle"><channel><item><s:version>20261101230000</s:version><s:shortVersionString>0.2.3</s:shortVersionString><enclosure url="https://example.com/download/Saturn.dmg" length="7" s:edSignature="'+base64.b64encode(b'x'*64).decode()+'"/></item></channel></rss>'
        self.feed = self.root / 'appcast.xml'
        self.feed.write_text(self.xml)

    def testExactArtifact(self):
        self.assertTrue(module.verify(self.feed, self.app, self.archive))

    def testRejectsWrongBuildSizeOriginAndUnsignedFeed(self):
        for old, new in [('20261101230000','202610301315'), ('length="7"','length="8"'),
                         ('https://example.com/download/Saturn.dmg','https://other.com/Saturn.dmg'), ('s:edSignature','signature')]:
            with self.subTest(old=old):
                self.feed.write_text(self.xml.replace(old,new))
                with self.assertRaises(AssertionError): module.verify(self.feed, self.app, self.archive)

    def testRejectsRepeatPublicationOrDowngrade(self):
        old = self.root / 'previous.xml'
        for build in ['20261101230000','20261102230000']:
            old.write_text(self.xml.replace('20261101230000',build))
            with self.assertRaises(AssertionError): module.verify(self.feed, self.app, self.archive, old)
