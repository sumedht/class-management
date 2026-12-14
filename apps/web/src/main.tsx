import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { ApiError, api } from './api/client';
import { session } from './auth/session';
import { ToastProvider } from './components/ui';
import { createAppRouter } from './router';
import './index.css';

/** A 401 from any call means the session ended: drop it and go to login. */
function onApiError(err: unknown) {
  if (err instanceof ApiError && err.status === 401) {
    session.set(null);
    router.navigate({ to: '/login', search: { redirect: router.state.location.href } });
  }
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onApiError }),
  mutationCache: new MutationCache({ onError: onApiError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Do not retry permission / not-found / validation errors.
      retry: (count, err) =>
        !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

const router = createAppRouter(queryClient);

// Check the saved sign-in with the server before the first screen is chosen.
if (session.get()) await api.auth.me();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
