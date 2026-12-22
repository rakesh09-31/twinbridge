import { useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { ProtectedRoute } from './components/ProtectedRoute';
import { SplashScreen } from './components/SplashScreen';
import { AuthProvider, getDashboardPathForRole, useAuth } from './contexts/AuthContext';
import { AiChatHubPage } from './pages/AiChatHubPage';
import { ApprovalsCenterPage } from './pages/ApprovalsCenterPage';
import { ClientAiTwinPage } from './pages/ClientAiTwinPage';
import { ClientChatsPage } from './pages/ClientChatsPage';
import { ClientChatWorkspacePage } from './pages/ClientChatWorkspacePage';
import { DevDemoAccountsPage } from './pages/DevDemoAccountsPage';
import { DevDemoConnectionsPage } from './pages/DevDemoConnectionsPage';
import { NotificationPreferencesPage } from './pages/NotificationPreferencesPage';
import { ProjectReportPage } from './pages/ProjectReportPage';
import { SolutionDiscoveryPage } from './pages/SolutionDiscoveryPage';
import { ClientCreateProjectPage } from './pages/ClientCreateProjectPage';
import { ClientDirectChatPage } from './pages/ClientDirectChatPage';
import { ClientDashboardPage } from './pages/ClientDashboardPage';
import { ClientProfilePage } from './pages/ClientProfilePage';
import { ClientProjectDetailPage } from './pages/ClientProjectDetailPage';
import { ClientProjectsPage } from './pages/ClientProjectsPage';
import { CommunicationsHubPage } from './pages/CommunicationsHubPage';
import { CreateHubPage } from './pages/CreateHubPage';
import { DualAgentCommunicationPage } from './pages/DualAgentCommunicationPage';
import { ExplorePage } from './pages/ExplorePage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { FreelancerAIAssistantPage } from './pages/FreelancerAIAssistantPage';
import { FreelancerClientWorkspacePage } from './pages/FreelancerClientWorkspacePage';
import { FreelancerAIProjectPage } from './pages/FreelancerAIProjectPage';
import { FreelancerDashboardPage } from './pages/FreelancerDashboardPage';
import { FreelancerExploreProjectsPage } from './pages/FreelancerExploreProjectsPage';
import { FreelancerPortfolioPage } from './pages/FreelancerPortfolioPage';
import { FreelancerProfilePage } from './pages/FreelancerProfilePage';
import { FreelancerWorkPage } from './pages/FreelancerWorkPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { MessagesPage } from './pages/MessagesPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PublicFreelancerProfilePage } from './pages/PublicFreelancerProfilePage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { SettingsPage } from './pages/SettingsPage';

function RoleHomeRoute() {
  const { role } = useAuth();
  return role === 'freelancer' ? <FreelancerDashboardPage /> : <ClientDashboardPage />;
}

function RoleProjectsRoute() {
  const { role } = useAuth();
  return role === 'freelancer' ? <FreelancerWorkPage /> : <ClientProjectsPage />;
}

function RoleMessagesRoute() {
  const { role } = useAuth();
  return <MessagesPage portalRole={role === 'freelancer' ? 'freelancer' : 'client'} />;
}

function RoleProfileRoute() {
  const { role } = useAuth();
  return role === 'freelancer' ? <FreelancerProfilePage /> : <ClientProfilePage />;
}

function RoleSettingsRoute({ isDark, onToggleTheme }: { isDark: boolean; onToggleTheme: () => void }) {
  const { role } = useAuth();
  return <SettingsPage portalRole={role === 'freelancer' ? 'freelancer' : 'client'} isDark={isDark} onToggleTheme={onToggleTheme} />;
}

const SPLASH_MIN_DURATION_MS = 1700;
const SPLASH_EXIT_DURATION_MS = 300;

function AppStartupGate({ children }: { children: ReactNode }) {
  const { user, role, loading: authLoading, profileLoading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [minDelayDone, setMinDelayDone] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setMinDelayDone(true), SPLASH_MIN_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const authReady = !authLoading && !(user && profileLoading && !role);

  useEffect(() => {
    if (!minDelayDone || !authReady || splashDone) {
      return;
    }

    if (location.pathname === '/') {
      if (user && role) {
        navigate(getDashboardPathForRole(role), { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    }

    setExiting(true);
    const hideTimer = window.setTimeout(() => setSplashDone(true), SPLASH_EXIT_DURATION_MS);
    return () => window.clearTimeout(hideTimer);
  }, [authReady, location.pathname, minDelayDone, navigate, role, splashDone, user]);

  return (
    <>
      {!splashDone && <SplashScreen exiting={exiting} />}
      <div className={!splashDone ? 'invisible h-0 overflow-hidden' : ''}>{children}</div>
    </>
  );
}

export function App() {
  const [isDark, setIsDark] = useState(true);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  const toggleTheme = () => setIsDark((prev) => !prev);

  return (
    <AuthProvider>
      <BrowserRouter>
        <AppStartupGate>
          <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-[#050505] dark:text-white">
            <Navbar isDark={isDark} onToggleTheme={toggleTheme} />
            <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            {/* Client Portal Routes */}
            <Route
              path="/client/dashboard"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientDashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/profile"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientProfilePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/projects/new"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientCreateProjectPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/projects"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientProjectsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/projects/:projectId"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientProjectDetailPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/settings"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <SettingsPage portalRole="client" isDark={isDark} onToggleTheme={toggleTheme} />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/messages"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <MessagesPage portalRole="client" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/messages/:conversationId"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <MessagesPage portalRole="client" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/communications"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <CommunicationsHubPage portalRole="client" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/ai-twin"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientAiTwinPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/ai-twin/:projectId"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientAiTwinPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/chats"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientChatsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/workspace/:username"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientChatWorkspacePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/direct/:freelancerId"
              element={
                <ProtectedRoute allowedRoles={['client']}>
                  <ClientDirectChatPage />
                </ProtectedRoute>
              }
            />

            {/* Freelancer Portal Routes */}
            <Route
              path="/freelancer/dashboard"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerDashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/profile"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerProfilePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/portfolio"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerPortfolioPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/explore"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerExploreProjectsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/work"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerWorkPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/work/:projectId"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerWorkPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/settings"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <SettingsPage portalRole="freelancer" isDark={isDark} onToggleTheme={toggleTheme} />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/messages"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <MessagesPage portalRole="freelancer" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/messages/:conversationId"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <MessagesPage portalRole="freelancer" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/workspace/:username"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerClientWorkspacePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/communications"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <CommunicationsHubPage portalRole="freelancer" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/ai-assistant"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerAIAssistantPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/freelancer/ai-assistant/:projectId"
              element={
                <ProtectedRoute allowedRoles={['freelancer']}>
                  <FreelancerAIProjectPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/shared/dual-agent/:projectId"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <DualAgentCommunicationPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/home"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <RoleHomeRoute />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/explore"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <ExplorePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/create"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <CreateHubPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/projects"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <RoleProjectsRoute />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/ai-chat"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <AiChatHubPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/messages"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <RoleMessagesRoute />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/messages/:conversationId"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <RoleMessagesRoute />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/freelancers/:username"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <PublicFreelancerProfilePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/approvals"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <ApprovalsCenterPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/projects/:projectId/discovery"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <SolutionDiscoveryPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/projects/:projectId/reports"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <ProjectReportPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings/notifications"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <NotificationPreferencesPage />
                </ProtectedRoute>
              }
            />
            {import.meta.env.DEV && (
              <>
                <Route path="/dev/demo-accounts" element={<DevDemoAccountsPage />} />
                <Route path="/dev/demo-connections" element={<DevDemoConnectionsPage />} />
              </>
            )}
            <Route
              path="/app/notifications"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <NotificationsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/profile"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <RoleProfileRoute />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings"
              element={
                <ProtectedRoute allowedRoles={['client', 'freelancer']}>
                  <RoleSettingsRoute isDark={isDark} onToggleTheme={toggleTheme} />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>
        </AppStartupGate>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
