import { Navigate, Route, Routes } from 'react-router-dom';
import HomePage from './pages/HomePage';
import LibraryPage from './pages/LibraryPage';
import UploadPage from './pages/UploadPage';
import ReaderPage from './pages/ReaderPage';
import MultivoicePage from './pages/MultivoicePage';
import HelpPage from './pages/HelpPage';
import NotFoundPage from './pages/NotFoundPage';
import ArrangePage from './pages/ArrangePage';
import AuditionPage from './pages/AuditionPage';
import BookmarksPage from './pages/BookmarksPage';
import SharingPage from './pages/SharingPage';
import SkinRefPanel from './components/common/SkinRefPanel';
import PublicShelfPage from './pages/PublicShelfPage';
import HelpSharingPage from './pages/HelpSharingPage';
import FixPage from './pages/FixPage';
import PdfPagesPage from './pages/PdfPagesPage';
import MobilePage from './pages/MobilePage';
import ImportWaitPage from './pages/ImportWaitPage';
import SettingsPage from './pages/SettingsPage';
import CollectionPage from './pages/CollectionPage';
import BrowsePage from './pages/BrowsePage';
import LoginPage from './pages/LoginPage';
import PastePage from './pages/PastePage';
import StatusPage from './pages/StatusPage';
import ConversionTestPage from './pages/ConversionTestPage';
import PdfTocTestPage from './pages/PdfTocTestPage';
import SentenceTestPage from './pages/SentenceTestPage';
import DesignSystemPage from './pages/DesignSystemPage';
import ImportJobsPanel from './components/common/ImportJobsPanel';
import BookPreview from './components/common/BookPreview';
import ShareMenu from './components/common/ShareMenu';
import { installLinkClicks } from './lib/linkClicks';
import { installCtrlShiftGuard } from './lib/ctrlShift';

// Ctrl+Alt+click opens links in a background tab, Ctrl+Shift+click pins a
// reader link's book to the bottom shelf — on every page, installed once.
installLinkClicks();
installCtrlShiftGuard();

export default function App() {
    return (
        <>
        <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/upload" element={<UploadPage />} />
            {/* Book ids can contain slashes in theory; the splat keeps them intact. */}
            <Route path="/reader/:slug/*" element={<ReaderPage />} />
            <Route path="/reader" element={<ReaderPage />} />
            <Route path="/multivoice" element={<MultivoicePage />} />
            <Route path="/multivoice.html" element={<MultivoicePage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="/help/sharing" element={<HelpSharingPage />} />
            <Route path="/arrange" element={<ArrangePage />} />
            <Route path="/audition" element={<AuditionPage />} />
            <Route path="/bookmarks" element={<BookmarksPage />} />
            <Route path="/sharing" element={<SharingPage />} />
            <Route path="/u/:username" element={<PublicShelfPage />} />
            <Route path="/fix" element={<FixPage />} />
            <Route path="/pdf-pages" element={<PdfPagesPage />} />
            <Route path="/mobile" element={<MobilePage />} />
            <Route path="/import-wait" element={<ImportWaitPage />} />
            <Route path="/import-wait.html" element={<ImportWaitPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            {/* /collection/<id>-<slug>: the server reads the leading id only. */}
            <Route path="/collection/:id" element={<CollectionPage />} />
            <Route path="/browse" element={<BrowsePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/paste" element={<PastePage />} />
            <Route path="/status" element={<StatusPage />} />
            {/* Developer pages */}
            <Route path="/test" element={<ConversionTestPage />} />
            <Route path="/test.html" element={<ConversionTestPage />} />
            <Route path="/pdf-toc-test" element={<PdfTocTestPage />} />
            <Route path="/pdf-toc-test.html" element={<PdfTocTestPage />} />
            <Route path="/tests/sentenceProcessing" element={<SentenceTestPage />} />
            <Route path="/design-system" element={<DesignSystemPage />} />
            <Route path="/index.html" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NotFoundPage />} />
        </Routes>
        {/* Floating imports panel: every page shows queued and running imports. */}
        <ImportJobsPanel />
        {/* Rest on a book card or spine for a large-cover flyout; right-click one for a share link. */}
        <BookPreview />
        <ShareMenu />
        {/* The image the current skin was modelled on, for comparing (Settings ▸ Skin). */}
        <SkinRefPanel />
        </>
    );
}
