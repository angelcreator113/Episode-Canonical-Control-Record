import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import { PulseRedirect, WebsiteRedirect, BookToWriteRedirect } from './routes/redirects';
import { AuthProvider, useAuth } from './contexts/AuthContext';

// Contexts
import { BulkSelectionProvider } from './contexts/BulkSelectionContext';
import { SearchFiltersProvider } from './contexts/SearchFiltersContext';

// Eager-loaded: critical path pages (login, landing, home)
import Login from './pages/Login';
import PublicLanding from './pages/PublicLanding';
import PublicRecap from './pages/PublicRecap';
import PublicShopLook from './pages/PublicShopLook';
import Home from './pages/Home';

// Dev-only token carrier (Shape A) — ruled at
// docs/audit/F-AUTH-1_Tier5_DevTokenCarrier_Ruling_2026-09-05.md clause 4.
// The dynamic import is only reachable when import.meta.env.DEV is true;
// Vite inlines that as a build-time constant, so in a production build this
// whole expression dead-code-eliminates to null before Rollup's chunking
// pass ever sees the import() call — the component and its chunk are
// absent from dist, not merely unrendered. Verified empirically against
// this exact build setup before writing this line.
const DevTokenCarrier = import.meta.env.DEV
  ? lazy(() => import('./pages/DevTokenCarrier'))
  : null;

// Paths exempt from the pre-auth redirect below. The carrier path is only
// ever appended when import.meta.env.DEV is true; Vite inlines that as a
// build-time constant, so in a production build the spread resolves to an
// empty array and the string literal itself is dropped by Rollup's
// dead-code elimination — same mechanism as DevTokenCarrier above.
// /teleprompter/remote: the teleprompter's phone remote, public (token in the
// URL's fragment), reached only from the desktop's QR code.
// The pages a signed-out visitor may open: lib/preAuthPaths (the public recap and Shop the Look pages among them).
import { REMOTE_PATH, isPreAuthPath } from './lib/preAuthPaths';
const DEV_PRE_AUTH_PATHS = import.meta.env.DEV ? ['/__dev-token-carrier'] : [];

// Lazy-loaded: all other pages (code-split into separate chunks)
const EpisodeDetail = lazy(() => import('./pages/EpisodeDetail'));
const NewEpisodeRedirect = lazy(() => import('./pages/NewEpisodeRedirect'));
const IconCueTimeline = lazy(() => import('./pages/IconCueTimeline'));
// Teleprompter: read a script or pasted text, and record yourself (Evoni, 2026-10-20).
const Teleprompter = lazy(() => import('./pages/Teleprompter'));
// Voice Studio (B2): an episode's line takes and approvals (Evoni, 2026-10-28). Since 2026-10-30
// it is the episode's Production → Voice tab; the page's old link lands there.
const VoiceStudioRedirect = lazy(() => import('./pages/VoiceStudio').then((m) => ({ default: m.VoiceStudioRedirect })));
// The teleprompter's phone remote (Teleprompter batch 3): public, no layout.
const TeleprompterRemote = lazy(() => import('./pages/TeleprompterRemote'));
const SearchResults = lazy(() => import('./pages/SearchResults'));
const UIOverlaysTab = lazy(() => import('./pages/UIOverlaysTab'));
const AdminPanel = lazy(() => import('./pages/AdminPanel'));
const TemplateManagement = lazy(() => import('./pages/TemplateManagement'));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const ShowManagement = lazy(() => import('./pages/ShowManagement'));
const ShowDetail = lazy(() => import('./pages/ShowDetail'));
const CreateShow = lazy(() => import('./pages/CreateShow'));
const EditShow = lazy(() => import('./pages/EditShow'));
// Wardrobe authoring consolidated to WorldAdmin's wardrobe tab (at /shows/:id).
// All standalone wardrobe pages (Wardrobe, WardrobeBrowser, WardrobeLibrary*,
// WardrobeAnalytics, OutfitSets, UniverseWardrobePage) and the
// wardrobeLibraryService + WardrobeAssignmentModal helpers have been removed.
// OutfitCalendar is still reachable at /wardrobe/calendar.
const OutfitCalendar = lazy(() => import('./pages/OutfitCalendar'));
const TemplateStudio = lazy(() => import('./pages/TemplateStudio'));
import EpisodeComposerRedirect from './components/EpisodeComposerRedirect';
import { thumbnailStudioHref } from './lib/thumbnailStudioHref';
import { WORLD_REDIRECTS, HUB_TABS, hubTarget } from './utils/worldRedirects';

/** A former world page's route opens its LalaVerse hub tab, carrying its old ?tab= as &sub=. */
function WorldHubRedirect({ tab }) {
  const { search } = useLocation();
  return <Navigate to={hubTarget(tab, search)} replace />;
}
const TemplateDesigner = lazy(() => import('./pages/TemplateDesigner'));
const YouTubeThumbnailStudio = lazy(() => import('./pages/YouTubeThumbnailStudio'));
const DecisionAnalyticsDashboard = lazy(() => import('./pages/DecisionAnalyticsDashboard'));
// The episode's multitrack editor on the C1 edit (Timeline Editor redesign P1, D2).
const EpisodeEditor = lazy(() => import('./pages/EpisodeEditor'));

// The old Timeline Editor's URLs land on the episode editor (deleted, Evoni 2026-11-03).
const LegacyTimelineRedirect = lazy(() => import('./pages/LegacyTimelineRedirect'));
const BeatGeneration = lazy(() => import('./pages/BeatGeneration'));
const EpisodeReview = lazy(() => import('./pages/EpisodeReview'));
const EvaluateEpisode = lazy(() => import('./pages/EvaluateEpisode'));
const EpisodeTodoPage = lazy(() => import('./pages/EpisodeTodoPage'));
const WorldAdmin = lazy(() => import('./pages/WorldAdmin'));
// The Season page (2026-10-25), reached from Producer Mode's banner (Season); it replaced the Season Plan tab.
const SeasonPage = lazy(() => import('./pages/SeasonPage'));
// The season plan on one printable page (2026-10-26): from the Season page's ⋯ menu and Overview.
const SeasonPlanPrint = lazy(() => import('./pages/SeasonPlanPrint'));
const EventPackagePage = lazy(() => import('./pages/EventPackagePage'));
const WorldStudio = lazy(() => import('./pages/WorldStudio'));
const SceneStudio = lazy(() => import('./pages/SceneStudio'));
const SceneStudioPage = lazy(() => import('./pages/SceneStudioPage'));
const ScenePlannerPage = lazy(() => import('./pages/ScenePlannerPage'));
const ThisWeekPage = lazy(() => import('./pages/ThisWeekPage'));
// The daily update (automation step 2; Evoni, 2026-10-18).
const DailyUpdate = lazy(() => import('./pages/DailyUpdate'));
const EpisodeScriptWriterPage = lazy(() => import('./pages/EpisodeScriptWriterPage'));
const FeedTimelinePage = lazy(() => import('./pages/FeedTimelinePage'));
const EventFeedDashboard = lazy(() => import('./pages/feed/EventFeedDashboard'));
// A show's settings are Admin's Show settings tab (Task #2914); the old
// /shows/:id/settings address opens it on that show, its ?tab= as ?sub=.
function ShowSettingsRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  const old = new URLSearchParams(search);
  const next = new URLSearchParams();
  next.set('tab', 'show-settings');
  next.set('show', id);
  for (const [k, v] of old) next.set(k === 'tab' ? 'sub' : k, v);
  return <Navigate to={`/admin?${next.toString()}`} replace />;
}
const ExportPage = lazy(() => import('./pages/ExportPage'));
const AssetLibrary = lazy(() => import('./pages/AssetLibrary'));
// Lala's Feed, standalone (Task #1631). The Sidebar's FRANCHISE entry links
// here with ?layer=lalaverse so it opens on the LalaVerse feed with the
// switcher still available (unlike New Episode's choose-host mode, which
// locks it); any other route to /feed keeps today's default layer.
// /feed is Social Media (2026-10-04): Posts by default, People (the
// profile generator) as a tab; its old ?layer= links still open People.
// It is The Pulse at /pulse (Task #2912); /feed redirects with its query
// and hash (routes/redirects, Task #3157).
const SocialMediaPage = lazy(() => import('./pages/SocialMediaPage'));
const CharacterRegistryPage = lazy(() => import('./pages/CharacterRegistryPage'));
const ContinuityEnginePage = lazy(() => import('./pages/ContinuityEnginePage'));
const UniversePage = lazy(() => import('./pages/UniversePage'));
const SeriesPage = lazy(() => import('./pages/SeriesPage'));
const UniverseProductionPage = lazy(() => import('./pages/UniverseProductionPage'));
const UniverseSocialImportPage = lazy(() => import('./pages/UniverseSocialImportPage'));
const StoryDashboardPage = lazy(() => import('./pages/StoryDashboardPage'));
const WritingRhythmPage = lazy(() => import('./pages/WritingRhythmPage'));
const ReadingMode = lazy(() => import('./pages/ReadingMode'));
const WriteMode = lazy(() => import('./pages/WriteMode'));
const RelationshipEngine = lazy(() => import('./pages/RelationshipEngine'));
const SessionStart = lazy(() => import('./pages/SessionStart'));
const PressPublisher = lazy(() => import('./pages/PressPublisher'));
const StoryEvaluationEngine = lazy(() => import('./pages/StoryEvaluationEngine'));
const StoryProposer = lazy(() => import('./pages/StoryProposer'));
const NovelAssembler = lazy(() => import('./pages/NovelAssembler'));
const StoryThreadTracker = lazy(() => import('./pages/StoryThreadTracker'));
const StoryCalendar = lazy(() => import('./pages/StoryCalendar'));
const StoryHealthDashboard = lazy(() => import('./pages/StoryHealthDashboard'));
const CharacterProfile = lazy(() => import('./pages/CharacterProfilePage'));
// Her learned voice (JustAWoman is no registry character; 2026-10-25).
const YourVoicePage = lazy(() => import('./pages/YourVoicePage'));
// Brands and companies (Evoni, 2026-10-18): each profile. The list is the
// LalaVerse hub's Brands tab (Evoni, 2026-10-19); /brands redirects there.
const BrandProfilePage = lazy(() => import('./pages/BrandProfilePage'));
const SetupWizard = lazy(() => import('./pages/SetupWizard'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const RecycleBin = lazy(() => import('./pages/RecycleBin'));
const ChapterJourney = lazy(() => import('./pages/ChapterJourney'));
const ChapterStructureEditor = lazy(() => import('./pages/ChapterStructureEditor'));
const QuickEpisodeCreator = lazy(() => import('./components/QuickEpisodeCreator'));
// Sidebar → Editor: every episode and where its edit stands (2026-11-03).
const EditorHub = lazy(() => import('./pages/EditorHub'));
// New Episode (episode creation step 4): "What starts this episode?", each
// way in leading to the Event Package. Its creator path is Lala's Feed in
// choose-host mode (Task #1628).
const NewEpisodeStarter = lazy(() => import('./pages/NewEpisodeStarter'));
const NarrativeControlCenter = lazy(() => import('./pages/NarrativeControlCenter'));
const AmberCommandCenter = lazy(() => import('./pages/AmberCommandCenter'));
const AICostTracker = lazy(() => import('./pages/AICostTracker'));
const CFOAgent = lazy(() => import('./pages/CFOAgent'));
const SiteOrganizer = lazy(() => import('./pages/SiteOrganizer'));
const DesignAgent = lazy(() => import('./pages/DesignAgent'));
const NarrativePressureDashboard = lazy(() => import('./pages/NarrativePressureDashboard'));
const FeedRelationshipMap = lazy(() => import('./pages/FeedRelationshipMap'));
const WorldSetupGuide = lazy(() => import('./pages/WorldSetupGuide'));
const PropertyManager = lazy(() => import('./pages/PropertyManager'));
const SocialTimeline = lazy(() => import('./pages/SocialTimeline'));
const SocialPersonality = lazy(() => import('./pages/SocialPersonality'));
const CharacterLifeSimulation = lazy(() => import('./pages/CharacterLifeSimulation'));
const CharacterDepthEngine = lazy(() => import('./pages/CharacterDepthEngine'));
const StoriesPage = lazy(() => import('./pages/StoriesPage'));
const TextureReviewPage = lazy(() => import('./pages/TextureReviewPage'));
// WorldView merged into CharacterRegistryPage

// Layout components — eager loaded (always visible)
import Sidebar from './components/layout/Sidebar';
import Header from './components/Header';
import ErrorBoundary from './components/ErrorBoundary';
import ToastProvider from './components/ToastContainer';
import OrientationToast from './components/OrientationToast';
import LoadingSkeleton from './components/LoadingSkeleton';
import AppAssistant from './components/AppAssistant';
import PullToRefresh from './components/PullToRefresh';
import CommandPalette from './components/CommandPalette';
import AdminOnly from './components/AdminOnly';

import './App.css';

/**
 * Protected Route Component
 * Redirects to login if not authenticated
 */
function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return <div style={{ padding: '2rem', textAlign: 'center' }}><LoadingSkeleton variant="page" /></div>;
  }

  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

/**
 * AppContent Component (inside Router)
 * Handles routing and layout
 */
function AppContent() {
  const { isAuthenticated, loading } = useAuth();
  const [currentEpisodeId, setCurrentEpisodeId] = useState(null);
  const navigate = useNavigate();
  const location = useLocation();
  const isNavigatingRef = useRef(false);

  // Extract episode ID from URL if present (skip non-ID segments like 'create')
  useEffect(() => {
    const match = location.pathname.match(/\/episodes\/([^/]+)/);
    if (match && match[1] && match[1] !== 'create') {
      setCurrentEpisodeId(match[1]);
    }
  }, [location.pathname]);

  // Sidebar open/close state (closed by default on mobile, open on desktop)
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 1279);
  const toggleSidebar = () => setSidebarOpen(o => !o);
  const closeSidebar = () => setSidebarOpen(false);

  // Sync sidebar state when crossing the 1279px breakpoint
  useEffect(() => {
    let wasDesktop = window.innerWidth > 1279;
    const onResize = () => {
      const isDesktop = window.innerWidth > 1279;
      if (isDesktop !== wasDesktop) {
        setSidebarOpen(isDesktop);
        wasDesktop = isDesktop;
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Debug logging - disabled to reduce console noise
  // useEffect(() => {
  //   console.log('[AppContent] Auth state changed:', { isAuthenticated, loading, pathname: location.pathname });
  // }, [isAuthenticated, loading, location.pathname]);

  // Redirect to home when logged in from login page (but allow direct navigation to other authenticated pages)
  useEffect(() => {
    if (!loading && isAuthenticated && location.pathname === '/login' && !isNavigatingRef.current) {
      console.log('[AppContent] User authenticated on login page, redirecting to home...');
      isNavigatingRef.current = true;
      navigate('/', { replace: true });
      setTimeout(() => { isNavigatingRef.current = false; }, 100);
    }
  }, [isAuthenticated, loading, location.pathname, navigate]);

  // Only redirect to login if not authenticated AND not currently loading auth state
  // Also check localStorage directly to survive React state races on refresh
  useEffect(() => {
    const hasToken = !!localStorage.getItem('authToken');
    if (!loading && !isAuthenticated && !hasToken && !isPreAuthPath(location.pathname) && !DEV_PRE_AUTH_PATHS.includes(location.pathname) && !isNavigatingRef.current) {
      console.log('[AppContent] User not authenticated, redirecting to landing...');
      isNavigatingRef.current = true;
      navigate('/', { replace: true });
      setTimeout(() => { isNavigatingRef.current = false; }, 100);
    }
  }, [isAuthenticated, loading, location.pathname, navigate]);



  // The phone remote (Teleprompter batch 3): public and outside the app's
  // layout, signed in or not. No Sidebar entry: the desktop teleprompter's
  // QR code is the way in.
  if (location.pathname === REMOTE_PATH) {
    return <Suspense fallback={null}><TeleprompterRemote /></Suspense>;
  }

  if (loading) {
    return (
      <div style={{ 
        display: 'flex', 
        justifyContent: 'center', 
        alignItems: 'center', 
        height: '100vh',
        fontSize: '18px',
        backgroundColor: '#f5f5f5'
      }}>
        <div style={{ textAlign: 'center' }}>
          <LoadingSkeleton variant="page" />
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Routes>
        <Route path="/" element={<PublicLanding />} />
        <Route path="/pulse-recap" element={<PublicRecap />} />
        <Route path="/pulse-recap/:id" element={<PublicRecap />} />
        <Route path="/shop-the-look" element={<PublicShopLook />} />
        <Route path="/shop-the-look/:key" element={<PublicShopLook />} />
        <Route path="/login" element={<Login />} />
        {import.meta.env.DEV && (
          <Route
            path="/__dev-token-carrier"
            element={
              <Suspense fallback={null}>
                <DevTokenCarrier />
              </Suspense>
            }
          />
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  // Check if current route is the episode editor, Scene Composer, Export, Storyteller, or WriteMode (full-screen modes)
  // Only match episode-scoped URLs for full-screen (not /studio/* picker pages)
  const isTimelineEditor = /\/episodes\/[^/]+\/editor(\/|$)/.test(location.pathname);
  const isExportPage = location.pathname.includes('/export');
  const isReadingMode = location.pathname.includes('/books/') && location.pathname.includes('/read');
  const isWriteMode = location.pathname.startsWith('/write/');
  const isChapterJourney = location.pathname.startsWith('/chapter/');
  // Social Import is now embedded in Universe page as a tab
  const isSetupWizard = location.pathname === '/setup';
  const isSceneStudioEditor = /\/studio\/scene(-set)?\//.test(location.pathname);
  const isFullScreen = isTimelineEditor || isExportPage || isReadingMode || isWriteMode || isChapterJourney || isSetupWizard || isSceneStudioEditor;
  const hideFooter = isFullScreen;

  return (
    <div className="app-layout">
      {/* Sidebar Navigation (hidden on full-screen modes) */}
      {!isFullScreen && (
        <Sidebar isOpen={sidebarOpen} onClose={closeSidebar} />
      )}
      
      <div className={`app-main-wrapper ${isFullScreen ? 'full-screen' : ''}`}>
        {!isFullScreen && (
          <Header
            navOpen={sidebarOpen}
            onNavToggle={toggleSidebar}
          />
        )}
        
        <main className="app-content">
          <Suspense fallback={<LoadingSkeleton variant="page" />}>
          <Routes>
          {/* ===== DASHBOARD ===== */}
          <Route path="/" element={<Home />} />
          <Route path="/start" element={<SessionStart />} />
          {/* The Website page is Admin's Website tab (Task #2913); the signed-in
              preview of the public site stays here (Task #2822). */}
          <Route path="/website" element={<WebsiteRedirect />} />
          <Route path="/site-preview" element={<PublicLanding preview />} />
          {/* The weekly Pulse recap, public (Task #3009): the same page signed in. */}
          <Route path="/pulse-recap" element={<PublicRecap />} />
          <Route path="/pulse-recap/:id" element={<PublicRecap />} />
          <Route path="/shop-the-look" element={<PublicShopLook />} />
          <Route path="/shop-the-look/:key" element={<PublicShopLook />} />
          
          {/* Universe */}
          <Route path="/universe" element={<UniversePage />} />
          <Route path="/universe/social-import" element={<UniverseSocialImportPage />} />
          <Route path="/universe/series" element={<SeriesPage />} />
          {/* Opens the active show's Producer Mode (audit IA-01); no dashboard of its own. */}
          <Route path="/universe/production" element={<UniverseProductionPage />} />
          <Route path="/universe/assets" element={<Navigate to="/assets" replace />} />
          <Route path="/universe/story-dashboard" element={<StoryDashboardPage />} />
          {/* The Show Bible is the LalaVerse hub's Bible tab (2026-10-04); /show-bible redirects there via HUB_TABS below. */}
          <Route path="/universe/knowledge" element={<Navigate to="/universe?tab=bible&sub=knowledge" replace />} />
          <Route path="/intelligence/franchise-brain" element={<Navigate to="/universe?tab=bible&sub=decisions" replace />} />
          <Route path="/intelligence/show-brain" element={<Navigate to="/universe?tab=bible&sub=knowledge" replace />} />
          <Route path="/universe/writing-rhythm" element={<WritingRhythmPage />} />

          {/* ===== PRE-PRODUCTION ROUTES ===== */}
          
          {/* Episodes — listing redirects to Shows */}
          <Route path="/episodes" element={<Navigate to="/shows" replace />} />
          {/* Legacy creation doors open the host-first New Episode starter (audit IA-03). */}
          <Route path="/episodes/create" element={<NewEpisodeRedirect />} />
          <Route path="/episodes/:episodeId/edit" element={<QuickEpisodeCreator />} />
          <Route path="/episodes/:id/evaluate" element={<EvaluateEpisode />} />
          <Route path="/episodes/:episodeId/todo" element={<EpisodeTodoPage />} />
          <Route path="/episodes/:episodeId/voice" element={<VoiceStudioRedirect />} />
          <Route path="/episodes/:episodeId" element={<EpisodeDetail />} />
          
          {/* Assets (Evoni, 2026-12-19): the eight asset catalog reads are an
              admin's while scoped creator and collaborator permissions do not
              exist, so this whole page is an admin's. AdminOnly explains it to
              anyone else instead of showing a page of refused requests; the
              server decides what each request may do. */}
          <Route path="/assets" element={<AdminOnly><AssetLibrary /></AdminOnly>} />
          
          {/* Shows */}
          <Route path="/shows" element={<ShowManagement />} />
          <Route path="/shows/create" element={<CreateShow />} />
          <Route path="/shows/:id" element={<ShowDetail />} />
          <Route path="/shows/:id/edit" element={<EditShow />} />
          <Route path="/shows/:id/world" element={<WorldAdmin />} />
          <Route path="/shows/:showId/season" element={<SeasonPage />} />
          <Route path="/shows/:showId/season/plan" element={<SeasonPlanPrint />} />
          <Route path="/shows/:showId/quick-episode" element={<NewEpisodeRedirect />} />
          {/* Production screens (Evoni, 2026-11-15): an ADMIN's. AdminOnly explains it to anyone else; the
              server decides what each request may do. */}
          <Route path="/shows/:showId/new-episode" element={<AdminOnly><NewEpisodeStarter /></AdminOnly>} />
          <Route path="/shows/:showId/events/:eventId" element={<AdminOnly><EventPackagePage /></AdminOnly>} />
          <Route path="/shows/:id/settings" element={<ShowSettingsRedirect />} />
          {/* Studio — universe-level entry points */}
          {/* The old Timeline Editor was deleted (Evoni, 2026-11-03): its links land on the editor. */}
          <Route path="/studio/timeline" element={<LegacyTimelineRedirect />} />
          <Route path="/studio/editor" element={<EditorHub />} />
          <Route path="/teleprompter" element={<Teleprompter />} />

          {/* Scene Studio (Canva-like visual editor) */}
          <Route path="/studio/scene/:sceneId" element={<SceneStudioPage />} />
          <Route path="/studio/scene-set/:sceneSetId" element={<SceneStudioPage />} />
          
          {/* Scene Library */}
          <Route path="/phone-hub" element={<UIOverlaysTab />} />
          <Route path="/episodes/:episodeId/plan" element={<ScenePlannerPage />} />
          <Route path="/episodes/:episodeId/script-writer" element={<EpisodeScriptWriterPage />} />
          <Route path="/shows/:showId/feed-timeline" element={<FeedTimelinePage />} />
          <Route path="/shows/:showId/feed-dashboard" element={<EventFeedDashboard />} />
          
          {/* ===== ANIMATIC SYSTEM ROUTES ===== */}
          
          {/* Beat Generation */}
          <Route path="/episodes/:episodeId/beats" element={<BeatGeneration />} />
          
          {/* The episode editor. /timeline was the old Timeline Editor (deleted 2026-11-03): it lands here. */}
          <Route path="/episodes/:episodeId/timeline" element={<LegacyTimelineRedirect />} />
          <Route path="/episodes/:episodeId/editor" element={<EpisodeEditor />} />
          <Route path="/episodes/:episodeId/icon-cues" element={<IconCueTimeline />} />
          
          {/* ===== PRODUCTION ROUTES ===== */}
          
          {/* Wardrobe */}
          <Route path="/wardrobe/calendar" element={<OutfitCalendar />} />
          
          {/* Template Library. The old episode composer link keeps its episode
              (audit LINK-02): it opens the thumbnail editor on that episode. */}
          <Route path="/episodes/:episodeId/composer" element={<EpisodeComposerRedirect />} />
          <Route path="/template-studio" element={<TemplateStudio />} />
          <Route path="/template-studio/youtube" element={<YouTubeThumbnailStudio />} />
          <Route path="/template-studio/designer" element={<TemplateDesigner />} />
          <Route path="/template-studio/designer/:templateId" element={<TemplateDesigner />} />
          
          {/* Compositions: retired (Evoni, 2026-10-20); an episode's thumbnail
              is edited only in Templates › YouTube thumbnails. */}
          <Route path="/compositions/:id" element={<Navigate to={thumbnailStudioHref()} replace />} />
          
          {/* Templates */}
          <Route path="/admin/templates" element={<TemplateManagement />} />
          
          {/* ===== POST-PRODUCTION ROUTES ===== */}
          
          {/* Thumbnail Gallery: retired (Evoni, 2026-10-20); its list and
              Delete are in the thumbnail editor, which this opens on the episode. */}
          <Route path="/thumbnails/:episodeId" element={<EpisodeComposerRedirect />} />
          
          {/* Export */}
          <Route path="/episodes/:episodeId/export" element={<ExportPage />} />
          
          {/* Review & Approve */}
          <Route path="/episodes/:episodeId/review" element={<EpisodeReview />} />
          
          {/* ===== MANAGEMENT ROUTES ===== */}
          
          {/* StoryTeller Book Editor */}
          <Route path="/stories" element={<StoriesPage />} />
          <Route path="/this-week" element={<ThisWeekPage />} />
          <Route path="/today" element={<DailyUpdate />} />
          <Route path="/storyteller" element={<Navigate to="/stories" replace />} />
          <Route path="/book/:id" element={<BookToWriteRedirect />} />
          <Route path="/books/:bookId/read" element={<ReadingMode />} />
          <Route path="/chapter/:bookId/:chapterId" element={<ChapterJourney />} />
          <Route path="/write/:bookId/:chapterId" element={<WriteMode />} />
          <Route path="/chapter-structure/:bookId/:chapterId" element={<ChapterStructureEditor />} />
          
          {/* PNOS Character Registry */}
          {/* Character production screens (character privacy, Evoni, 2026-11-16): their reads are an ADMIN's on
              the server, so AdminOnly explains that to anyone else instead of an empty or failed page. */}
          <Route path="/character-registry" element={<AdminOnly><CharacterRegistryPage /></AdminOnly>} />
          <Route path="/character/:id" element={<AdminOnly><CharacterProfile /></AdminOnly>} />
          <Route path="/your-voice" element={<YourVoicePage />} />
          <Route path="/brands" element={<Navigate to="/universe?tab=brands" replace />} />
          <Route path="/brands/:slug" element={<BrandProfilePage />} />
          <Route path="/setup" element={<SetupWizard />} />
          
          
          {/* PNOS Continuity Engine */}
          <Route path="/continuity" element={<ContinuityEnginePage />} />
          
          {/* PNOS Relationships — Unified Tree + Web + Candidates + List */}
          <Route path="/relationships" element={<AdminOnly><RelationshipEngine /></AdminOnly>} />

          {/* The duplicate world editors' routes open their owner's page on
              the matching tab (audit IA-04; docs/WORLD_ROUTE_OWNERSHIP.md). */}
          {Object.entries(WORLD_REDIRECTS).map(([path, to]) => (
            <Route key={path} path={path} element={<Navigate to={to} replace />} />
          ))}
          <Route path="/world-setup" element={<WorldSetupGuide />} />
          <Route path="/property-manager" element={<PropertyManager />} />

          {/* Social Timeline Engine — Feed layers, viral spread, engagement, drama, cultural memory */}
          <Route path="/social-timeline" element={<SocialTimeline />} />

          {/* Social Personality Engine — Traits, archetypes, motivations, reputation, arcs, algorithm */}
          <Route path="/social-personality" element={<SocialPersonality />} />

          {/* Character Life Simulation — Career stages, paths, relationships, rivalries, migration, persona */}
          <Route path="/character-life-simulation" element={<CharacterLifeSimulation />} />

          {/* Character Depth Engine — Body, money, time, cosmology, blind spot, joy, change capacity */}
          <Route path="/character-depth-engine" element={<CharacterDepthEngine />} />

          {/* The world pages are the LalaVerse hub's tabs (2026-10-04); each
              former route opens its tab, carrying its old ?tab= as &sub=. */}
          {Object.entries(HUB_TABS).map(([path, tab]) => <Route key={path} path={path} element={<WorldHubRedirect tab={tab} />} />)}

          {/* Show Brain — Master Intelligence Document: identity, world rules, stats, economy, beats, 5 brains, canon */}
          <Route path="/show-brain" element={<Navigate to="/universe?tab=bible&sub=knowledge" replace />} />
          
          {/* Narrative Control Center — Continuity, Arcs, Timeline, Pipeline, Threads */}
          <Route path="/narrative-control" element={<NarrativeControlCenter />} />

          {/* PNOS Story Engine — 50-Story Arc System */}
          <Route path="/story-engine" element={<Navigate to="/stories" replace />} />

          {/* Texture Review — confirm/reject texture layers per story */}
          <Route path="/texture-review/:storyNumber" element={<TextureReviewPage />} />

          {/* PNOS Story Evaluation Engine — Multi-voice generation + editorial scoring */}
          <Route path="/story-evaluation" element={<StoryEvaluationEngine />} />

          {/* Scene Intelligence Engine — Propose + Character Growth */}
          <Route path="/scene-proposer" element={<StoryProposer />} />

          {/* Story Thread Tracker — Threads, Memories, Continuity, Voice */}
          <Route path="/story-threads" element={<StoryThreadTracker />} />

          {/* Story Calendar — Timeline events + clock markers */}
          <Route path="/story-calendar" element={<StoryCalendar />} />

          {/* Story Health Dashboard — Quality metrics + velocity + arc progress */}
          <Route path="/story-health" element={<StoryHealthDashboard />} />

          {/* World Studio — LalaVerse world character hub */}
          <Route path="/world-studio" element={<WorldStudio />} />

          {/* Book Scene Studio — Intimate scene generation + reader */}
          <Route path="/scene-studio" element={<SceneStudio />} />

          {/* The Pulse (formerly Social Media at /feed; docs/design/2026-10-the-pulse.md).
              Old /feed links, query included, redirect here. */}
          <Route path="/pulse" element={<SocialMediaPage />} />
          <Route path="/feed" element={<PulseRedirect />} />

          {/* Narrative Pressure Dashboard — Feed Nervous System */}
          <Route path="/pressure" element={<AdminOnly><NarrativePressureDashboard /></AdminOnly>} />
          <Route path="/feed-relationships" element={<AdminOnly><FeedRelationshipMap /></AdminOnly>} />
          
          {/* PNOS Social Import Pipeline — redirects to Universe page */}
          <Route path="/social-import" element={<Navigate to="/universe/social-import" replace />} />

          {/* Franchise Brain — redirects to Show Bible decisions */}
          <Route path="/franchise-brain" element={<Navigate to="/universe?tab=bible&sub=decisions" replace />} />
          
          {/* PNOS Novel Assembler */}
          <Route path="/assembler" element={<NovelAssembler />} />
          
          {/* PNOS LalaVerse Press — Publisher Dashboard */}
          <Route path="/press" element={<PressPublisher />} />
          
          {/* Search */}
          <Route path="/search" element={<SearchResults />} />
          
          {/* Analytics and the admin tools (Admin › Tools): AdminOnly shows
              non-admins an "Admins only" note; their APIs are ADMIN-only. */}
          <Route path="/analytics/decisions" element={<AdminOnly><DecisionAnalyticsDashboard /></AdminOnly>} />
          <Route path="/ai-costs" element={<AdminOnly><AICostTracker /></AdminOnly>} />
          <Route path="/cfo" element={<AdminOnly><CFOAgent /></AdminOnly>} />
          <Route path="/site-organizer" element={<AdminOnly><SiteOrganizer /></AdminOnly>} />
          <Route path="/design-agent" element={<AdminOnly><DesignAgent /></AdminOnly>} />
          
          {/* Admin */}
          <Route path="/admin" element={<AdminOnly><AdminPanel /></AdminOnly>} />
          <Route path="/admin/audit" element={<AdminOnly><AuditLog /></AdminOnly>} />
          
          {/* Diagnostics */}

          {/* Amber Command Center */}
          <Route path="/amber" element={<AdminOnly><AmberCommandCenter /></AdminOnly>} />

          {/* Settings */}
          <Route path="/settings" element={<SettingsPage />} />
          
          {/* Recycle Bin */}
          <Route path="/recycle-bin" element={<AdminOnly><RecycleBin /></AdminOnly>} />

          {/* World View — the LalaVerse hub's State tab */}
          <Route path="/world" element={<Navigate to="/universe?tab=state" replace />} />

          {/* If authenticated user tries to access login, redirect to home */}
          <Route path="/login" element={<Navigate to="/" replace />} />
          
          {/* Fallback - redirect unknown routes to home */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
          </Suspense>
      </main>

      {/* Hide footer on editor routes for immersive experience */}
      {!hideFooter && (
        <footer className="app-footer">
          <p>&copy; 2026 Episode Control System. Built with React + Vite</p>
        </footer>
      )}
      </div>

      {/* Orientation awareness toast */}
      <OrientationToast />

      {/* Pull-to-refresh for standalone PWA (no browser refresh button) */}
      <PullToRefresh />

      {/* Global Command Palette — Ctrl+K cross-system search */}
      <CommandPalette />

      {/* AI Assistant — top-right corner */}
      <AppAssistant
        appContext={(() => {
          const p = location.pathname;
          const pageNames = {
            '/': 'Home Dashboard',
            '/universe': 'Universe Hub',
            '/universe/social-import': 'Social Import',
            '/universe/series': 'Series',
            '/universe/wardrobe': 'Wardrobe Library',
            '/universe/assets': 'Assets',
            '/universe/story-dashboard': 'Story Dashboard',
            '/universe/knowledge': 'Franchise Brain',
            '/intelligence/franchise-brain': 'Franchise Brain',
            '/intelligence/show-brain': 'Show Brain',
            '/universe/writing-rhythm': 'Writing Rhythm',
            '/character-registry': 'Character Registry',
            '/your-voice': 'Your voice',
            '/relationships': 'Relationship Engine',
            '/continuity': 'Continuity Engine',
            '/story-engine': 'Story Engine',
            '/story-evaluation': 'Story Evaluation Engine',
            '/storyteller': 'Storyteller Book Editor',
            '/world-studio': 'World Studio',
            '/scene-studio': 'Book Scene Studio',
            '/pulse': 'The Pulse',
            '/brands': 'Brands & companies',
            '/social-timeline': 'Social Timeline Engine',
            '/social-personality': 'Social Personality Engine',
            '/feed-relationships': 'Pulse Relationship Map',
            '/world-setup': 'World Setup Guide',
            '/property-manager': 'Property Manager',
            '/cultural-calendar': 'Cultural Calendar',
            '/influencer-systems': 'Influencer Systems',
            '/world-infrastructure': 'World Infrastructure',
            '/character-life-simulation': 'Character Life Simulation',
            '/cultural-memory': 'Cultural Memory',
            '/world-dashboard': 'World Dashboard',
            '/world-foundation': 'World Foundation',
            '/social-systems': 'Social Systems',
            '/culture-events': 'Culture & Events',
            '/character-depth-engine': 'Character Depth Engine',
            '/show-brain': 'Show Brain',
            '/narrative-control': 'Narrative Control Center',
            '/scene-proposer': 'Scene Proposer',
            '/pressure': 'Narrative Pressure Dashboard',
            '/assembler': 'Novel Assembler',
            '/press': 'LalaVerse Press',
            '/wardrobe-library': 'Wardrobe Library',
            '/template-studio': 'Template Studio',
            '/amber': 'Amber Command Center',
            '/settings': 'Settings',
            '/setup': 'Setup Wizard',
          };
          // Extract IDs from URL for deeper context
          const charMatch = p.match(/\/character\/([^/]+)/);
          const bookMatch = p.match(/\/(?:books?|write|chapter)\/([^/]+)/);
          const chapterMatch = p.match(/\/(?:write|chapter)\/[^/]+\/([^/]+)/);
          const showMatch = p.match(/\/shows\/([^/]+)/);
          const episodeMatch = p.match(/\/episodes\/([^/]+)/);
          const ctx = {
            currentView: p,
            pageName: pageNames[p] || (charMatch ? 'Character Profile' : bookMatch ? 'Book Editor' : showMatch ? 'Show Detail' : episodeMatch ? 'Episode Detail' : p),
          };
          if (charMatch) ctx.activeCharacterId = charMatch[1];
          if (bookMatch) ctx.activeBookId = bookMatch[1];
          if (chapterMatch) ctx.activeChapterId = chapterMatch[1];
          if (showMatch) ctx.activeShowId = showMatch[1];
          if (episodeMatch && episodeMatch[1] !== 'create') ctx.activeEpisodeId = episodeMatch[1];
          if (currentEpisodeId) ctx.currentEpisodeId = currentEpisodeId;
          // Pass URL search params for tab context
          const sp = new URLSearchParams(location.search);
          if (sp.get('tab')) ctx.activeTab = sp.get('tab');
          if (sp.get('view')) ctx.activeView = sp.get('view');
          return ctx;
        })()}
        onNavigate={(path) => navigate(path)}
        onRefresh={() => window.dispatchEvent(new Event('app-refresh'))}
      />
    </div>
  );
}

/**
 * Main App Component
 * Wraps everything with providers and router
 */
function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <BulkSelectionProvider>
            <SearchFiltersProvider>
              <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <AppContent />
              </Router>
            </SearchFiltersProvider>
          </BulkSelectionProvider>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
