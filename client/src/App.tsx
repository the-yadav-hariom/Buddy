import React, { Component, useCallback, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { apiClient, getAuthToken, setAuthToken } from './api/client';
import type { AuthUser } from './types/api';
import { useRealtimeStream } from './hooks/useRealtimeStream';
import Layout, { type NavTab } from './components/Layout';
import LiveStreamPage from './components/LiveStreamPage';
import HrManagementPage from './components/HrManagementPage';
import InterviewConfirmationPage from './components/InterviewConfirmationPage';
import PublicRegistrationPage from './components/PublicRegistrationPage';
import { CodebaseDockerPage, FacePipelinePage, PgvectorSchemaPage } from './components/ArchitecturePages';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 3000 },
  },
});

class AppErrorBoundary extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background p-6">
          <div className="max-w-md w-full bg-surface-container-lowest p-6 rounded-xl shadow-lg border border-error/30">
            <h2 className="font-headline-md text-error">Dashboard Render Error</h2>
            <p className="font-body-sm text-on-surface-variant mt-2">{this.state.error.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 px-4 py-2 rounded-lg bg-primary text-on-primary font-label-md"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function DashboardShell() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [publicFormMode, setPublicFormMode] = useState(
    () => window.location.pathname === '/register' || window.location.hash === '#/register'
  );
  const [activeTab, setActiveTab] = useState<NavTab>('live');
  const [confirmationCandidateId, setConfirmationCandidateId] = useState<string>('');
  const [darkMode, setDarkMode] = useState(false);
  const [toast, setToast] = useState<{ title: string; desc: string; isError?: boolean } | null>(null);

  // Login form state
  const [email, setEmail] = useState('admin@buddy.ai');
  const [password, setPassword] = useState('Admin@123');
  const [loginErr, setLoginErr] = useState('');

  const showToast = useCallback((title: string, desc: string, isError = false) => {
    setToast({ title, desc, isError });
    setTimeout(() => {
      setToast((curr) => (curr?.title === title ? null : curr));
    }, 4000);
  }, []);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }
    apiClient
      .getMe()
      .then((res) => setUser(res.user))
      .catch(() => setAuthToken(null))
      .finally(() => setAuthChecking(false));
  }, []);

  const handleStatsPush = useCallback((stats: unknown) => {
    queryClient.setQueryData(['stats-today'], stats);
  }, []);

  const { connected, lastLatencyMs, overlaysByCam, events, sendFrame, pushLocalOverlays } =
    useRealtimeStream(handleStatsPush);

  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: () => apiClient.getHealth(),
    enabled: Boolean(user),
    refetchInterval: 15000,
  });

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr('');
    try {
      const res = await apiClient.login(email, password);
      setUser(res.user);
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : 'Login failed');
    }
  };

  if (publicFormMode) {
    return (
      <PublicRegistrationPage
        onBackToLogin={(candidateId) => {
          if (window.location.pathname === '/register') {
            window.history.pushState({}, '', '/');
          } else {
            window.location.hash = '';
          }
          if (candidateId) {
            setConfirmationCandidateId(candidateId);
            setActiveTab('confirmation');
          }
          setPublicFormMode(false);
        }}
      />
    );
  }

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background font-headline-sm text-primary">
        Initializing BUDDY Biometric Console...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <form onSubmit={handleLogin} className="max-w-md w-full bg-surface-container-lowest p-space-xl rounded-xl shadow-lg border border-outline-variant/40 flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <div className="h-10 px-3 bg-primary rounded-lg flex items-center gap-1.5 text-on-primary">
              <span className="material-symbols-outlined">fingerprint</span>
              <span className="font-headline-sm">BUDDY</span>
            </div>
            <span className="font-label-sm px-2 py-0.5 rounded bg-surface-container-high text-primary">V2.4-PROD</span>
          </div>
          <div>
            <h1 className="font-headline-md text-on-surface">Biometric Operations Sign-In</h1>
            <p className="font-body-sm text-on-surface-variant">JWT Role-Based Access (Admin &amp; Staff)</p>
          </div>
          {loginErr && <div className="p-2.5 rounded-lg bg-error-container text-on-error-container font-body-sm">{loginErr}</div>}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            className="h-10 px-3 rounded-lg bg-surface-container-low outline-none border border-outline-variant"
          />
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="h-10 px-3 rounded-lg bg-surface-container-low outline-none border border-outline-variant"
          />
          <button type="submit" className="h-10 rounded-lg bg-primary text-on-primary font-label-lg cursor-pointer hover:bg-primary-container">
            Sign In to Command Center
          </button>
          <div className="flex gap-2 text-label-sm">
            <button
              type="button"
              onClick={() => {
                setEmail('admin@buddy.ai');
                setPassword('Admin@123');
              }}
              className="flex-1 py-1.5 rounded bg-surface-container-low text-primary cursor-pointer"
            >
              Demo Admin
            </button>
            <button
              type="button"
              onClick={() => {
                setEmail('staff@buddy.ai');
                setPassword('Staff@123');
              }}
              className="flex-1 py-1.5 rounded bg-surface-container-low text-secondary cursor-pointer"
            >
              Demo Staff
            </button>
          </div>
          <div className="pt-2 border-t border-surface-container flex items-center justify-between text-body-sm">
            <span className="text-on-surface-variant">Are you a shortlisted candidate?</span>
            <button
              type="button"
              onClick={() => {
                window.history.pushState({}, '', '/register');
                setPublicFormMode(true);
              }}
              className="text-primary font-label-md hover:underline cursor-pointer"
            >
              Fill Registration Form →
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      health={health}
      user={user}
      onLogout={() => {
        setAuthToken(null);
        setUser(null);
      }}
      toast={toast}
      onDismissToast={() => setToast(null)}
    >
      {activeTab === 'live' && (
        <LiveStreamPage
          wsConnected={connected}
          lastLatencyMs={lastLatencyMs}
          overlaysByCam={overlaysByCam}
          liveEvents={events}
          sendFrame={sendFrame}
          pushLocalOverlays={pushLocalOverlays}
          showToast={showToast}
          onNavigateHr={() => setActiveTab('hr')}
          onOpenConfirmation={(candidateId) => {
            setConfirmationCandidateId(candidateId);
            setActiveTab('confirmation');
          }}
        />
      )}
      {activeTab === 'schema' && <PgvectorSchemaPage showToast={showToast} />}
      {activeTab === 'pipeline' && <FacePipelinePage />}
      {activeTab === 'hr' && (
        <HrManagementPage
          showToast={showToast}
          onOpenConfirmation={(candidateId) => {
            setConfirmationCandidateId(candidateId);
            setActiveTab('confirmation');
          }}
        />
      )}
      {activeTab === 'confirmation' && (
        <InterviewConfirmationPage showToast={showToast} initialCandidateId={confirmationCandidateId} />
      )}
      {activeTab === 'codebase' && <CodebaseDockerPage />}
    </Layout>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <DashboardShell />
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
