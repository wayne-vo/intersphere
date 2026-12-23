import { lazy, Suspense, useMemo } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { useStatus } from "@/lib/api";
import { detectLocale, I18nContext, makeT } from "@/lib/i18n";
import { storedTheme, useApplyTheme } from "@/lib/theme";
import { Shell } from "@/components/Shell";
import { Button, Spinner } from "@/components/ui";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { LoginPage, SetupPage } from "@/pages/Auth";
import { TodayPage } from "@/pages/Today";
import { PaperlessUploadProvider } from "@/components/documents/PaperlessUploads";
import { UploadProvider } from "@/components/files/Uploads";
import { SettingsIndex, SettingsLayout } from "@/pages/settings/Layout";
import { AboutPage, AppearancePage, ProfilePage, SecurityPage } from "@/pages/settings/Account";
import { DrivesPage } from "@/pages/settings/Drives";
import { SidebarSettingsPage } from "@/pages/settings/SidebarSettings";

const FilesPage = lazy(() => import("@/pages/files/FilesPage").then((m) => ({ default: m.FilesPage })));
const DrivePage = lazy(() => import("@/pages/files/FilesPage").then((m) => ({ default: m.DrivePage })));
const OfficePage = lazy(() => import("@/pages/OfficePage").then((m) => ({ default: m.OfficePage })));
const DocumentsPage = lazy(() => import("@/pages/documents/DocumentsPage").then((m) => ({ default: m.DocumentsPage })));
const FoldersPage = lazy(() => import("@/pages/documents/FoldersPage").then((m) => ({ default: m.FoldersPage })));
const DocumentDetailPage = lazy(() => import("@/pages/documents/DocumentDetail").then((m) => ({ default: m.DocumentDetailPage })));
const AreaPage = lazy(() => import("@/pages/areas/AreaPage").then((m) => ({ default: m.AreaPage })));
const AreasPage = lazy(() => import("@/pages/areas/AreasPage").then((m) => ({ default: m.AreasPage })));
const InboxPage = lazy(() => import("@/pages/areas/InboxPage").then((m) => ({ default: m.InboxPage })));
const SearchPage = lazy(() => import("@/pages/SearchPage").then((m) => ({ default: m.SearchPage })));
const ConnectionsPage = lazy(() => import("@/pages/settings/Connections").then((m) => ({ default: m.ConnectionsPage })));
const PhotosPage = lazy(() => import("@/pages/photos/PhotosPage").then((m) => ({ default: m.PhotosPage })));
const DocumentPhotosPage = lazy(() => import("@/pages/photos/DocumentPhotos").then((m) => ({ default: m.DocumentPhotosPage })));
const SortPage = lazy(() => import("@/pages/photos/SortPage").then((m) => ({ default: m.SortPage })));
const TrashPage = lazy(() => import("@/pages/photos/Cleanup").then((m) => ({ default: m.TrashPage })));
const DuplicatesPage = lazy(() => import("@/pages/photos/Duplicates").then((m) => ({ default: m.DuplicatesPage })));
const ArchivePage = lazy(() => import("@/pages/photos/Cleanup").then((m) => ({ default: m.ArchivePage })));
const LockedPage = lazy(() => import("@/pages/photos/Locked").then((m) => ({ default: m.LockedPage })));
const AlbumPage = lazy(() => import("@/pages/photos/PhotosPage").then((m) => ({ default: m.AlbumPage })));
const FolderPage = lazy(() => import("@/pages/photos/Folders").then((m) => ({ default: m.FolderPage })));
const SimilarPage = lazy(() => import("@/pages/photos/SimilarPage").then((m) => ({ default: m.SimilarPage })));
const ReviewsPage = lazy(() => import("@/pages/photos/Reviews").then((m) => ({ default: m.ReviewsPage })));
const ReviewPage = lazy(() => import("@/pages/photos/Reviews").then((m) => ({ default: m.ReviewPage })));
const PersonPage = lazy(() => import("@/pages/photos/People").then((m) => ({ default: m.PersonPage })));
const ServicesPage = lazy(() => import("@/pages/settings/Admin").then((m) => ({ default: m.ServicesPage })));
const UsersPage = lazy(() => import("@/pages/settings/Admin").then((m) => ({ default: m.UsersPage })));

export function App() {
  const status = useStatus();
  const user = status.data?.user;
  const locale = user?.locale ?? detectLocale();
  useApplyTheme(user?.theme ?? storedTheme());
  const i18n = useMemo(() => ({ locale, t: makeT(locale) }), [locale]);

  // Keep <html lang> in sync for screen readers and hyphenation.
  if (typeof document !== "undefined") document.documentElement.lang = locale;

  let content;
  if (status.isLoading) {
    content = (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner />
      </div>
    );
  } else if (status.isError || !status.data) {
    content = (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-muted">{i18n.t("error.generic")}</p>
        <Button onClick={() => status.refetch()}>{i18n.t("common.retry")}</Button>
      </div>
    );
  } else if (status.data.needsSetup) {
    content = <SetupPage />;
  } else if (!user) {
    content = <LoginPage />;
  } else {
    content = (
      <UploadProvider>
      <PaperlessUploadProvider>
      <Suspense
        fallback={
          <div className="flex min-h-[50vh] items-center justify-center">
            <Spinner />
          </div>
        }
      >
      <Routes>
        <Route path="office" element={<OfficePage />} />
        <Route path="photos/sort" element={<SortPage />} />
        <Route element={<Shell />}>
          <Route index element={<TodayPage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="areas" element={<AreasPage />} />
          <Route path="areas/:id" element={<AreaPage />} />
          <Route path="inbox" element={<InboxPage />} />
          <Route path="files/*" element={<FilesPage />} />
          <Route path="drives/:driveId/*" element={<DrivePage />} />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="documents/folders/:by?/:first?/:second?" element={<FoldersPage />} />
          <Route path="documents/:id" element={<DocumentDetailPage />} />
          <Route path="photos" element={<PhotosPage />} />
          <Route path="photos/documents" element={<DocumentPhotosPage />} />
          <Route path="photos/trash" element={<TrashPage />} />
          <Route path="photos/duplicates" element={<DuplicatesPage />} />
          <Route path="photos/locked" element={<LockedPage />} />
          <Route path="photos/archive" element={<ArchivePage />} />
          <Route path="photos/albums/:id" element={<AlbumPage />} />
          <Route path="photos/folders/:id" element={<FolderPage />} />
          <Route path="photos/people/:id" element={<PersonPage />} />
          <Route path="photos/similar/:id" element={<SimilarPage />} />
          <Route path="photos/reviews" element={<ReviewsPage />} />
          <Route path="photos/reviews/trips/:id" element={<ReviewPage kind="trips" />} />
          <Route path="photos/reviews/people/:id" element={<ReviewPage kind="people" />} />
          <Route path="settings" element={<SettingsLayout />}>
            <Route index element={<SettingsIndex />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="appearance" element={<AppearancePage />} />
            <Route path="connections" element={<ConnectionsPage />} />
            <Route path="drives" element={<DrivesPage />} />
            <Route path="sidebar" element={<SidebarSettingsPage />} />
            <Route path="security" element={<SecurityPage />} />
            <Route path="about" element={<AboutPage />} />
            {user.role === "admin" && <Route path="services" element={<ServicesPage />} />}
            {user.role === "admin" && <Route path="users" element={<UsersPage />} />}
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      </Suspense>
      </PaperlessUploadProvider>
      </UploadProvider>
    );
  }

  return (
    <I18nContext.Provider value={i18n}>
      <BrowserRouter>
        <ErrorBoundary>{content}</ErrorBoundary>
      </BrowserRouter>
    </I18nContext.Provider>
  );
}
