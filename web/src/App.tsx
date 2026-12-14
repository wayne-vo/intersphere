import { useMemo } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { useStatus } from "@/lib/api";
import { detectLocale, I18nContext, makeT } from "@/lib/i18n";
import { storedTheme, useApplyTheme } from "@/lib/theme";
import { Shell } from "@/components/Shell";
import { Button, Spinner } from "@/components/ui";
import { LoginPage, SetupPage } from "@/pages/Auth";
import { TodayPage } from "@/pages/Today";
import { FilesPage } from "@/pages/files/FilesPage";
import { OfficePage } from "@/pages/OfficePage";
import { DocumentsPage } from "@/pages/documents/DocumentsPage";
import { DocumentDetailPage } from "@/pages/documents/DocumentDetail";
import { PaperlessUploadProvider } from "@/components/documents/PaperlessUploads";
import { AlbumPage, PersonPage, PhotosPage } from "@/pages/photos/PhotosPage";
import { UploadProvider } from "@/components/files/Uploads";
import { SettingsIndex, SettingsLayout } from "@/pages/settings/Layout";
import { AboutPage, AppearancePage, ProfilePage, SecurityPage } from "@/pages/settings/Account";
import { ConnectionsPage } from "@/pages/settings/Connections";
import { ServicesPage, UsersPage } from "@/pages/settings/Admin";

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
      <Routes>
        <Route path="office" element={<OfficePage />} />
        <Route element={<Shell />}>
          <Route index element={<TodayPage />} />
          <Route path="files/*" element={<FilesPage />} />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="documents/:id" element={<DocumentDetailPage />} />
          <Route path="photos" element={<PhotosPage />} />
          <Route path="photos/albums/:id" element={<AlbumPage />} />
          <Route path="photos/people/:id" element={<PersonPage />} />
          <Route path="settings" element={<SettingsLayout />}>
            <Route index element={<SettingsIndex />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="appearance" element={<AppearancePage />} />
            <Route path="connections" element={<ConnectionsPage />} />
            <Route path="security" element={<SecurityPage />} />
            <Route path="about" element={<AboutPage />} />
            {user.role === "admin" && <Route path="services" element={<ServicesPage />} />}
            {user.role === "admin" && <Route path="users" element={<UsersPage />} />}
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      </PaperlessUploadProvider>
      </UploadProvider>
    );
  }

  return (
    <I18nContext.Provider value={i18n}>
      <BrowserRouter>{content}</BrowserRouter>
    </I18nContext.Provider>
  );
}
