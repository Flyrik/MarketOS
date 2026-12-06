import { useEffect } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { ThemeProvider } from './ThemeProvider.jsx'
import { RequireAuth, RequirePermission } from './RouteGuards.jsx'
import { restoreSession, useSession } from '../lib/auth/session.js'
import { ToastProvider } from '../components/ui/ToastProvider.jsx'
import { AppShell } from '../components/layout/AppShell.jsx'
import { LoginPage } from '../features/auth/LoginPage.jsx'
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx'
import { CatalogPage } from '../features/catalog/CatalogPage.jsx'
import { InventoryPage } from '../features/inventory/InventoryPage.jsx'
import { OrdersPage } from '../features/orders/OrdersPage.jsx'
import { StatusPage } from '../features/status/StatusPage.jsx'
import { NotFoundPage, RouteErrorPage } from '../features/errors/ErrorPages.jsx'

restoreSession()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Inutile d'insister sur un service arrêté, un refus de droits ou une ressource absente.
      retry: (failureCount, error) => !error?.isUnavailable && ![401, 403, 404, 429].includes(error?.status) && failureCount < 2,
    },
  },
})

/** À la déconnexion, on vide le cache : les données d'un rôle ne fuient pas vers le suivant. */
function SessionCacheGuard() {
  const { status } = useSession()
  useEffect(() => {
    if (status === 'anonymous') queryClient.clear()
  }, [status])
  return null
}

const router = createBrowserRouter([
  { path: '/connexion', element: <LoginPage /> },
  {
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      {
        errorElement: <RouteErrorPage />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'catalogue', element: <CatalogPage /> },
          {
            path: 'stock',
            element: (
              <RequirePermission permission="stock.read">
                <InventoryPage />
              </RequirePermission>
            ),
          },
          {
            path: 'commandes',
            element: (
              <RequirePermission permission="orders.read">
                <OrdersPage />
              </RequirePermission>
            ),
          },
          {
            path: 'services',
            element: (
              <RequirePermission permission="platform.status">
                <StatusPage />
              </RequirePermission>
            ),
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
])

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionCacheGuard />
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}
